/* eslint-disable @typescript-eslint/no-explicit-any -- a scenario script that inspects dozens
   of result shapes; typing each `r` would triple its length and add nothing it checks */
import "./load-env";
// Never let this reach a mailbox: with neither configured, the mailer prints to the console.
delete process.env.BREVO_API_KEY;
delete process.env.SMTP_URL;

import { prisma } from "../src/lib/db";
import { visibleLocationIds } from "../src/lib/auth/access";
import type { CurrentSession } from "../src/lib/auth/session";
import { inviteUser, listTeam, updateMember, deactivateMember, resendInvite, revokeInvite } from "../src/lib/auth/team";
import { listDistricts, createDistrict, updateDistrict, deleteDistrict } from "../src/lib/auth/districts";
import { listOrganization, createLocation, updateLocation } from "../src/lib/auth/locations";
import type { Geocoder } from "../src/lib/geocode";
import { updatePassport } from "../src/lib/units/passport";
import { insertReadings, writeErrorStatus } from "../src/lib/readings/write";
import { resolveWindow } from "../src/lib/readings/window";
import { readingSeries, weatherSeries } from "../src/lib/readings/series";
import { insertWeather, sampleWeather, backfillWeather } from "../src/lib/weather/store";
import { zonedParts, zonedToUtcMs, addZonedDays } from "../src/lib/tz";
import { runOfflineCheck, resolveOfflineForSensor, processNewReading } from "../src/lib/alerts/service";
import { addPhoto, deletePhoto, photoContent, listPhotos } from "../src/lib/units/photos";
import { localStorage as localPhotoStorage, type ObjectStorage } from "../src/lib/storage";
import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Runs the team and district services end to end against a throwaway database, through every
 * corner case the spec lists. Refuses to run anywhere that looks like production.
 *
 *   docker run -d --name qimby-dev -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=qimby -p 55432:5432 postgres:18
 *   DATABASE_URL=postgres://postgres:dev@127.0.0.1:55432/qimby npx prisma migrate deploy
 *   DATABASE_URL=postgres://postgres:dev@127.0.0.1:55432/qimby npm run test:integration
 *
 * Not part of `npm test`: it needs a database, and the unit suite must stay runnable without one.
 */
const host = /@([^/?]+)/.exec(process.env.DATABASE_URL ?? "")?.[1] ?? "";
if (!/^(localhost|127\.0\.0\.1)/.test(host)) {
  console.error(`ОТКАЗ: это не локальная база (${host})`);
  process.exit(1);
}

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? "✓" : "✗"} ${name}${detail && !ok ? `  — ${detail}` : ""}`);
}
const session = (u: { id: string }): Promise<CurrentSession> =>
  prisma.user.findUniqueOrThrow({ where: { id: u.id } }).then((user) => ({ sessionId: "t", user, expiresAt: new Date(Date.now() + 1e6) }));
const console_log = console.log;
console.log = (...a: unknown[]) => { if (!String(a[0]).startsWith("[mail]")) console_log(...a); };

// ---- clean slate: the whole database, children before parents ----
// A throwaway database is the contract, but `prisma dev` serves one store whatever name the
// URL carries, so the seed's equipment may be here too. Everything goes — before the run, and
// again after it, so the scenarios' restaurants never mix into a developer's local data.
async function wipe() {
await prisma.unitPhoto.deleteMany();
await prisma.unitChange.deleteMany();
await prisma.reading.deleteMany();
await prisma.alert.deleteMany();
await prisma.sensorChannel.deleteMany();
await prisma.sensor.deleteMany();
await prisma.gateway.deleteMany();
await prisma.unit.deleteMany();
await prisma.unknownUplink.deleteMany();
await prisma.userDistrict.deleteMany();
await prisma.locationAccess.deleteMany();
await prisma.user.deleteMany();
await prisma.district.deleteMany();
await prisma.weatherReading.deleteMany();
await prisma.location.deleteMany();
await prisma.organization.deleteMany();
}
await wipe();

// ---- seed ----
const org = await prisma.organization.create({ data: { name: "Test Org" } });
const mk = (name: string) =>
  prisma.location.create({ data: { name, address: "1 st", city: "X", state: "CA", zip: "00000", lat: 0, lng: 0, organizationId: org.id } });
const [L1, L2, L3] = await Promise.all([mk("Loc 1"), mk("Loc 2"), mk("Loc 3")]);
const mkUser = (email: string, role: "owner" | "district_manager" | "technician" | "admin", orgId: string | null = org.id) =>
  prisma.user.create({ data: { email, role, status: "active", organizationId: orgId, passwordHash: "x", emailVerifiedAt: new Date() } });
const owner = await mkUser("owner@t.io", "owner");
const dm = await mkUser("dm@t.io", "district_manager");
const tech = await mkUser("tech@t.io", "technician");
await mkUser("dev@t.io", "admin", null);
const S = { owner: await session(owner), dm: await session(dm), tech: await session(tech) };
const BASE = "https://example.invalid";

console.log("\n=== дистрикты ===");
let r: any = await listDistricts(S.owner);
check("владелец видит 0 дистриктов и 3 неразмещённых", r.ok && r.data.districts.length === 0 && r.data.unassigned.length === 3);
r = await createDistrict(S.owner, { name: "North" });
check("создание дистрикта", r.ok && r.data.name === "North");
const D1 = r.data.id;
r = await createDistrict(S.owner, { name: "North" });
check("повтор имени → 409", !r.ok && r.status === 409, `${r.code}`);
r = await createDistrict(S.dm, { name: "Mine" });
check("менеджер не создаёт дистрикты → 403", !r.ok && r.status === 403);
r = await updateDistrict(S.owner, D1, { locationIds: [L1.id, L2.id] });
check("привязка двух локаций", r.ok && r.data.locations.length === 2);
r = await listDistricts(S.owner);
check("неразмещённой осталась одна", r.ok && r.data.unassigned.length === 1 && r.data.unassigned[0].id === L3.id);
r = await updateDistrict(S.owner, D1, { locationIds: [L1.id, "nope"] });
check("несуществующая локация → 400", !r.ok && r.status === 400, `${r.code}`);

console.log("\n=== скоуп менеджера через дистрикт ===");
r = await updateMember(S.owner, dm.id, { districtIds: [D1] });
check("менеджеру назначен дистрикт", r.ok && r.data.districts.length === 1);
let vis = await visibleLocationIds(await session(dm));
check("менеджер видит ровно L1 и L2", vis !== "all" && vis.length === 2 && vis.includes(L1.id) && vis.includes(L2.id));
r = await updateDistrict(S.owner, D1, { locationIds: [L1.id] });
vis = await visibleLocationIds(await session(dm));
check("локацию убрали из дистрикта → менеджер сразу её не видит, без правок на нём", vis !== "all" && vis.length === 1 && vis[0] === L1.id);

console.log("\n=== приглашения ===");
r = await inviteUser(S.dm, { email: "t2@t.io", role: "technician", locationIds: [L1.id] }, BASE);
check("менеджер приглашает техника на свою локацию", r.ok && r.data.status === "invited" && r.data.invite && !r.data.invite.expired);
const t2 = r.data;
r = await inviteUser(S.dm, { email: "t3@t.io", role: "technician", locationIds: [L3.id] }, BASE);
check("менеджер НЕ может выдать локацию вне своего охвата → 403", !r.ok && r.status === 403 && r.code === "beyond_reach", `${r.code}`);
r = await inviteUser(S.dm, { email: "dm2@t.io", role: "district_manager" }, BASE);
check("менеджер НЕ может создать менеджера → 403", !r.ok && r.status === 403);
r = await inviteUser(S.tech, { email: "x@t.io", role: "technician" }, BASE);
check("техник не приглашает никого → 403", !r.ok && r.status === 403);
r = await inviteUser(S.owner, { email: "t2@t.io", role: "technician" }, BASE);
check("повторное приглашение того же email → 409 user_exists", !r.ok && r.status === 409 && r.code === "user_exists", `${r.code}`);
r = await inviteUser(S.owner, { email: "admin-wannabe@t.io", role: "admin" as never }, BASE);
check("роль admin по приглашению не выдаётся", !r.ok && r.status === 403);
const tok = await prisma.authToken.findFirst({ where: { userId: t2.id, usedAt: null } });
const ttlH = tok ? (tok.expiresAt.getTime() - Date.now()) / 36e5 : 0;
check("срок приглашения ≈ 72 часа", ttlH > 71.9 && ttlH <= 72, `${ttlH.toFixed(2)} ч`);

console.log("\n=== список команды ===");
r = await listTeam(S.owner);
const emails = r.ok ? r.data.map((m: any) => m.email) : [];
check("владелец видит всех своих (4) и не видит admin", r.ok && emails.length === 4 && !emails.includes("dev@t.io"), emails.join(","));
r = await listTeam(S.dm);
check("менеджер видит только техников на своих локациях (t2)", r.ok && r.data.length === 1 && r.data[0].email === "t2@t.io", r.ok ? r.data.map((m: any) => m.email).join(",") : r.code);
r = await listTeam(S.tech);
check("техник команду не видит → 403", !r.ok && r.status === 403);

console.log("\n=== повтор и отзыв приглашения ===");
r = await resendInvite(S.owner, t2.id, BASE);
check("повторная отправка", r.ok && r.data.status === "invited");
const live = await prisma.authToken.count({ where: { userId: t2.id, usedAt: null } });
check("старая ссылка погашена, живая ровно одна", live === 1, `${live}`);
r = await resendInvite(S.owner, tech.id, BASE);
check("повтор для активного → 409", !r.ok && r.status === 409);
r = await revokeInvite(S.owner, t2.id);
check("отзыв неиспользованного приглашения", r.ok);
check("аккаунт удалён, email свободен", (await prisma.user.findUnique({ where: { email: "t2@t.io" } })) === null);
r = await revokeInvite(S.owner, tech.id);
check("отзыв для активного → 409, надо деактивировать", !r.ok && r.status === 409);

console.log("\n=== последний владелец ===");
r = await deactivateMember(S.owner, owner.id);
check("единственный владелец не может деактивировать себя → 409", !r.ok && r.code === "last_owner", `${r.code}`);
r = await updateMember(S.owner, owner.id, { role: "technician" });
check("…и не может снять с себя роль → 409", !r.ok && r.code === "last_owner", `${r.code}`);
r = await inviteUser(S.owner, { email: "o2@t.io", role: "owner" }, BASE);
check("приглашён второй владелец", r.ok && r.data.role === "owner");
const o2 = r.data;
r = await deactivateMember(S.owner, owner.id);
check("второй ещё не активен → всё ещё 409", !r.ok && r.code === "last_owner");
await prisma.user.update({ where: { id: o2.id }, data: { status: "active" } });
r = await deactivateMember(S.owner, owner.id);
check("второй активен → первый может деактивироваться", r.ok && r.data.status === "deactivated");
check("сессии деактивированного удалены", (await prisma.session.count({ where: { userId: owner.id } })) === 0);
const S2 = { owner: await session(o2) };

console.log("\n=== смена роли и удаление дистрикта ===");
r = await updateMember(S2.owner, dm.id, { role: "technician" });
check("DM → техник: скоуп дистриктов очищен", r.ok && r.data.role === "technician" && r.data.districts.length === 0 && r.data.locations.length === 0);
r = await updateMember(S2.owner, dm.id, { role: "district_manager", districtIds: [D1] });
check("обратно в DM с дистриктом", r.ok && r.data.districts.length === 1);
r = await deleteDistrict(S2.owner, D1);
check("удаление дистрикта, 1 локация осиротела", r.ok && r.data.orphanedLocations === 1, JSON.stringify(r));
vis = await visibleLocationIds(await session(dm));
check("менеджер после удаления дистрикта видит ничего", vis !== "all" && vis.length === 0);
r = await listDistricts(S2.owner);
check("все 3 локации снова неразмещённые", r.ok && r.data.unassigned.length === 3);


console.log("\n=== рестораны: таблица владельца ===");
// No network in a test: the geocoder is a stub that answers with a point derived from the street.
const pin: Geocoder = async (a) => (a.address.includes("nowhere") ? null : { lat: 33 + a.address.length, lng: -117, precision: "address" });
r = await listOrganization(S2.owner);
check("владелец видит таблицу: 3 ресторана, все открыты", r.ok && r.data.locations.length === 3 && r.data.locations.every((l: any) => l.active), r.ok ? "" : `${r.code}`);
check("в таблице есть кого назначать: менеджеры и техники организации", r.ok && r.data.managers.length >= 1 && r.data.technicians.length >= 1);
const NEW = { name: "Loc 4", address: "77 Main St", city: "Norco", state: "CA", zip: "92860" };
r = await createLocation(S2.owner, NEW, pin);
check("владелец добавляет ресторан; адрес поставлен на карту, зона по штату", r.ok && r.data.lat === 33 + NEW.address.length && r.data.timezone === "America/Los_Angeles", r.ok ? "" : `${r.code}`);
const L4 = r.data.id;
r = await createLocation(S2.owner, NEW, pin);
check("повтор имени → 409", !r.ok && r.status === 409 && r.code === "location_exists", `${r.code}`);
r = await createLocation(S.dm, { ...NEW, name: "Loc 5" }, pin);
check("менеджер не добавляет рестораны → 403", !r.ok && r.status === 403);
r = await createLocation(S2.owner, { ...NEW, name: "Loc 6", address: "nowhere" }, pin);
check("адрес не найден → 422, ресторан не создан", !r.ok && r.status === 422 && r.code === "address_not_found", `${r.code}`);
r = await updateLocation(S2.owner, L4, { name: "Loc 4 renamed" }, pin);
check("переименование", r.ok && r.data.name === "Loc 4 renamed" && r.data.lat === 33 + NEW.address.length);
r = await updateLocation(S2.owner, L4, { name: "Loc 1" }, pin);
check("переименование в занятое имя → 409", !r.ok && r.status === 409);
r = await updateLocation(S2.owner, L4, { address: "1 Short" }, pin);
check("смена адреса ставит пин заново", r.ok && r.data.lat === 33 + "1 Short".length);

console.log("\n=== люди на ресторане ===");
vis = await visibleLocationIds(await session(dm));
check("менеджер пока не видит ничего", vis !== "all" && vis.length === 0);
r = await updateLocation(S2.owner, L4, { managerIds: [dm.id], technicianIds: [tech.id] }, pin);
check("назначены менеджер и техник", r.ok && r.data.managers.length === 1 && r.data.technicians.length === 1, r.ok ? "" : `${r.code}`);
vis = await visibleLocationIds(await session(dm));
check("менеджер видит ресторан напрямую, без дистрикта", vis !== "all" && vis.includes(L4));
vis = await visibleLocationIds(await session(tech));
check("техник тоже", vis !== "all" && vis.includes(L4));
r = await updateLocation(S2.owner, L4, { technicianIds: [dm.id] }, pin);
check("менеджер в колонке техников → 400", !r.ok && r.status === 400 && r.code === "unknown_person", `${r.code}`);
r = await updateLocation(S2.owner, L4, { managerIds: [] }, pin);
vis = await visibleLocationIds(await session(dm));
check("снятый менеджер сразу не видит", r.ok && vis !== "all" && !vis.includes(L4));

console.log("\n=== закрытие ресторана ===");
const unit = await prisma.unit.create({ data: { locationId: L4, type: "freezer", name: "F", rangeMinF: -10, rangeMaxF: 10 } });
const alert = await prisma.alert.create({ data: { unitId: unit.id, type: "temp_out_of_range" } });
r = await updateLocation(S2.owner, L4, { active: false }, pin);
check("закрыт", r.ok && !r.data.active && r.data.deactivatedAt !== null);
vis = await visibleLocationIds(await session(tech));
check("техник закрытый ресторан не видит", vis !== "all" && !vis.includes(L4));
vis = await visibleLocationIds(S2.owner);
check("владелец в списках тоже не видит", vis !== "all" && !vis.includes(L4));
r = await listDistricts(S2.owner);
check("в дистриктах его нет", r.ok && !r.data.unassigned.some((l: any) => l.id === L4));
const a = await prisma.alert.findUniqueOrThrow({ where: { id: alert.id } });
check("открытый алерт закрыт вместе с рестораном", a.resolvedAt !== null);
r = await listOrganization(S2.owner);
check("в таблице владельца он остался, последним и закрытым", r.ok && r.data.locations.at(-1).id === L4 && !r.data.locations.at(-1).active);
r = await updateLocation(S2.owner, L4, { active: true }, pin);
vis = await visibleLocationIds(await session(tech));
check("открыт заново — техник снова видит", r.ok && r.data.active && vis !== "all" && vis.includes(L4));

console.log("\n=== паспорт юнита ===");
// L4 is the restaurant the technician was placed on from the owner's table above
const pUnit = await prisma.unit.create({ data: { locationId: L4, type: "ac", name: "AC-P", rangeMinF: 65, rangeMaxF: 80 } });
r = await updatePassport(await session(tech), pUnit.id, { model: "TRANE 4TTR3036", capacitor: "45/5 µF, 370V" });
check("техник заполняет паспорт на своей точке", r.ok && r.data.model === "TRANE 4TTR3036" && r.data.changed.length === 2, r.ok ? "" : `${r.code}`);
check("паспорт помнит, кто и когда", r.ok && r.data.updatedBy?.id === tech.id && r.data.updatedAt !== null);
r = await updatePassport(await session(tech), pUnit.id, { model: "TRANE 4TTR3036" });
check("повтор того же значения ничего не меняет", r.ok && r.data.changed.length === 0);
r = await updatePassport(await session(tech), pUnit.id, { serial: "NEW-001", capacitor: null });
check("серийник записан, капаситор очищен", r.ok && r.data.serial === "NEW-001" && r.data.capacitor === null);
const log = await prisma.unitChange.findMany({ where: { unitId: pUnit.id }, orderBy: { id: "asc" } });
check("лог: 4 изменения, старые значения сохранены", log.length === 4 && log.some((c) => c.field === "capacitor" && c.oldValue === "45/5 µF, 370V" && c.newValue === null), `${log.length}`);
r = await updatePassport(S2.owner, pUnit.id, { year: 2014 });
check("владелец тоже правит паспорт", r.ok && r.data.year === 2014);
const stranger = await mkUser("stranger@t.io", "technician");
r = await updatePassport(await session(stranger), pUnit.id, { year: 2015 });
check("техник без этой точки → 404", !r.ok && r.status === 404, `${r.code}`);

console.log("\n=== фото шильдика ===");
const photoDir = await mkdtemp(join(tmpdir(), "qimby-photos-"));
const store = localPhotoStorage(photoDir);
const jpeg = { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]), contentType: "image/jpeg", width: 1600, height: 1200 };
const techS = await session(tech);
r = await addPhoto(techS, pUnit.id, jpeg, store);
check("техник добавляет фото на своей точке", r.ok, r.ok ? "" : `${r.code}`);
const firstPhoto = r.ok ? r.data.id : "";
const firstRow = await prisma.unitPhoto.findUniqueOrThrow({ where: { id: firstPhoto } });
check("файл лёг в хранилище", (await stat(join(photoDir, firstRow.path))).size === jpeg.bytes.byteLength);
for (let k = 0; k < 4; k++) await addPhoto(techS, pUnit.id, jpeg, store);
r = await addPhoto(techS, pUnit.id, jpeg, store);
check("шестое фото → 409", !r.ok && r.status === 409 && r.code === "too_many", r.ok ? "" : `${r.code}`);
r = await addPhoto(techS, pUnit.id, { ...jpeg, contentType: "application/pdf" }, store);
check("не картинка → 415", !r.ok && r.status === 415);
r = await addPhoto(await session(stranger), pUnit.id, jpeg, store);
check("техник без этой точки → 404", !r.ok && r.status === 404);
r = await listPhotos(techS, pUnit.id);
check("список: пять фото, можно править", r.ok && r.data.photos.length === 5 && r.data.canEdit);
r = await photoContent(techS, pUnit.id, firstPhoto, store);
check("фото отдаётся тому, кто видит юнит", r.ok && "bytes" in r.data && r.data.bytes.byteLength === jpeg.bytes.byteLength);
r = await photoContent(await session(stranger), pUnit.id, firstPhoto, store);
check("чужому — 404", !r.ok && r.status === 404);
r = await deletePhoto(techS, pUnit.id, firstPhoto, store);
const gone = await stat(join(photoDir, firstRow.path)).then(() => false, () => true);
check("удаление убирает и запись, и файл", r.ok && gone && (await prisma.unitPhoto.count({ where: { id: firstPhoto } })) === 0);
const off: ObjectStorage = { mode: "off", put: async () => { throw new Error("off"); }, remove: async () => {}, signedUrl: async () => null, read: async () => { throw new Error("off"); } };
r = await addPhoto(techS, pUnit.id, jpeg, off);
check("хранилище не настроено → 503, ничего не записано", !r.ok && r.status === 503 && r.code === "storage_off");

console.log("\n=== запись показаний: дубль молча, всё остальное громко ===");
const wSensor = await prisma.sensor.create({ data: { devEui: "A8404100000000FF", locationId: L4 } });
const row = { unitId: pUnit.id, sensorId: wSensor.id, channel: 1, tempF: 70, probeTempF: 55, measuredAt: new Date("2026-10-03T10:00:00Z") };
let w = await insertReadings(prisma, [row]);
check("первая запись проходит", w.length === 1);
w = await insertReadings(prisma, [row]);
check("тот же датчик, канал и время — пропущен без ошибки", w.length === 0);
// The September failure: the id counter behind the rows. A skip-any-conflict insert lost
// every reading this way without a word; the targeted one must throw.
// Point the counter at an id that is already taken: the next insert must collide on it.
await prisma.$executeRawUnsafe(`SELECT setval('"Reading_id_seq"', (SELECT min(id) FROM "Reading"), false)`);
let threw = false;
try {
  await insertReadings(prisma, [{ ...row, measuredAt: new Date("2026-10-03T10:05:00Z") }]);
} catch {
  threw = true;
}
check("сломанный счётчик — ошибка, а не тишина", threw);
check("ошибка записи видна в счётчике для health", writeErrorStatus().failures >= 1);
await prisma.$executeRawUnsafe(`SELECT setval('"Reading_id_seq"', (SELECT max(id) FROM "Reading"), true)`);

console.log("\n=== график: окно и корзины по часам ресторана ===");
// A restaurant in Los Angeles with a unit that reported every hour for three days around the
// night the clocks went forward (8 Mar 2026, 2 AM → 3 AM). Buckets must be cut on its own clock.
const laLoc = await prisma.location.create({ data: { name: "LA", address: "1", city: "LA", state: "CA", zip: "90001", lat: 34, lng: -118, organizationId: org.id, timezone: "America/Los_Angeles" } });
const laUnit = await prisma.unit.create({ data: { locationId: laLoc.id, type: "freezer", name: "F-LA", rangeMinF: -10, rangeMaxF: 10 } });
const laSensor = await prisma.sensor.create({ data: { devEui: "A8404100000000AA", locationId: laLoc.id } });
const marchStart = Date.UTC(2026, 2, 7, 8); // 7 Mar, midnight PST
await insertReadings(prisma, Array.from({ length: 72 }, (_, i) => ({ unitId: laUnit.id, sensorId: laSensor.id, channel: 1, tempF: i % 10, probeTempF: null, measuredAt: new Date(marchStart + i * 3_600_000) })));
const LA = "America/Los_Angeles";
const localHM = (iso: string) => { const p = zonedParts(Date.parse(iso), LA); return [p.h, p.mi] as const; };

let wr = resolveWindow({ from: "2026-01-01T08:00:00Z", to: "2026-10-01T07:00:00Z" }, Date.UTC(2026, 9, 3, 17));
check("девять месяцев → корзины по 12 часов", wr.ok && wr.window.bucketMinutes === 720, JSON.stringify(wr));
let series = wr.ok ? await readingSeries(prisma, laUnit.id, wr.window, LA) : [];
// 72 hours from midnight 7 Mar, one of the days 23 hours long, reach midnight on the 10th: seven buckets
check("все корзины начинаются в местную полночь или полдень", series.length === 7 && series.every((pt) => { const [h, m] = localHM(pt.t); return (h === 0 || h === 12) && m === 0; }), series.map((pt) => pt.t).join(","));
check("ни одно показание не потеряно при усреднении", series.reduce((a, pt) => a + (pt.n ?? 0), 0) === 72);
const shortNight = series.find((pt) => pt.t === "2026-03-08T08:00:00.000Z");
check("корзина ночи перевода часов короче: 11 показаний, не 12", shortNight?.n === 11, `n=${shortNight?.n}`);
check("после перевода полдень — уже 19:00 UTC, и корзина там есть", series.some((pt) => pt.t === "2026-03-08T19:00:00.000Z"));
check("в корзине есть min и max", series.every((pt) => pt.min !== undefined && pt.max !== undefined && pt.min <= pt.tempF && pt.tempF <= pt.max));

wr = resolveWindow({ from: "2026-03-08T08:00:00Z", to: "2026-03-09T08:00:00Z" }, Date.UTC(2026, 9, 3, 17));
series = wr.ok ? await readingSeries(prisma, laUnit.id, wr.window, LA) : [];
check("сутки → сырые показания, включая оба края", wr.ok && wr.window.bucketMinutes === null && series.length === 25, `${series.length}`);
check("показания в сыром виде без min/max", series.every((pt) => pt.min === undefined));

wr = resolveWindow({ range: "1w" }, Date.now());
series = wr.ok ? await readingSeries(prisma, laUnit.id, wr.window, LA) : [];
check("пресет за неделю: мартовских показаний в нём нет", wr.ok && wr.window.live && series.length === 0);
check("период длиннее года отклоняется", !resolveWindow({ from: "2025-01-01T00:00:00Z", to: "2026-03-01T00:00:00Z" }).ok);

console.log("\n=== погода: воздух снаружи для графика AC ===");
// Open-Meteo stands in for itself: a fetcher that answers with a fixed sample and counts calls
let weatherCalls = 0;
const fakeMeteo = (async (url: string) => {
  weatherCalls++;
  const u = new URL(url);
  if (u.searchParams.has("hourly")) {
    // The hours asked for: from `past_days` ago (forecast) or `start_date` (archive), to now
    const start = u.searchParams.has("past_days")
      ? Date.now() - Number(u.searchParams.get("past_days")) * 86_400_000
      : Date.parse(u.searchParams.get("start_date")!);
    const time: number[] = [];
    for (let t = Math.ceil(start / 3_600_000) * 3_600_000; t <= Date.now(); t += 3_600_000) time.push(t / 1000);
    return new Response(JSON.stringify({ hourly: { time, temperature_2m: time.map((_, i) => 50 + (i % 20)), weather_code: time.map(() => 1) } }));
  }
  return new Response(JSON.stringify({ current: { time: 1_790_000_000, temperature_2m: 66.5, weather_code: 3 } }));
}) as unknown as typeof fetch;
let ws = await sampleWeather(prisma, Date.now(), fakeMeteo);
check("проба раз в четверть часа: по одной на открытый ресторан", ws !== null && ws.sampled >= 5 && ws.stored === ws.sampled, JSON.stringify(ws));
const callsAfterFirst = weatherCalls;
ws = await sampleWeather(prisma, Date.now(), fakeMeteo);
check("минуту спустя — ничего не запрашивается", ws === null && weatherCalls === callsAfterFirst);
ws = await sampleWeather(prisma, Date.now() + 16 * 60_000, fakeMeteo);
check("тот же штамп Open-Meteo второй раз — строки не прибавилось, ошибки нет", ws !== null && ws.stored === 0 && ws.sampled >= 5, JSON.stringify(ws));
const closedLoc = await prisma.location.create({ data: { name: "Closed", address: "1", city: "X", state: "NJ", zip: "07601", lat: 0, lng: 0, organizationId: org.id, deactivatedAt: new Date() } });
ws = await sampleWeather(prisma, Date.now() + 32 * 60_000, fakeMeteo);
check("закрытый ресторан не опрашивается", ws !== null && (await prisma.weatherReading.count({ where: { locationId: closedLoc.id } })) === 0);
const twoDaysAgo = Date.now() - 86_400_000 * 2;
const bf = await backfillWeather(prisma, twoDaysAgo, fakeMeteo);
const laRow = bf.find((r) => r.name === "LA");
check("бэкфилл: двое суток по часам получены и записаны для LA", laRow !== undefined && laRow.fetched >= 47 && laRow.fetched <= 49 && laRow.stored === laRow.fetched, JSON.stringify(laRow));
check("повторный бэкфилл ничего не дублирует", (await backfillWeather(prisma, twoDaysAgo, fakeMeteo)).every((r) => r.stored === 0));

wr = resolveWindow({ from: new Date(twoDaysAgo).toISOString(), to: new Date().toISOString() });
let wsr = wr.ok ? await weatherSeries(prisma, laLoc.id, wr.window, LA) : [];
// One hour either way: the window's edges and the fake's first hour are rounded differently
check("двое суток → погода по часам, как записана", wsr.length >= 47 && wsr.length <= 49 && wsr.every((pt) => pt.tempF >= 50 && pt.tempF < 70), `${wsr.length}`);
wr = resolveWindow({ from: "2026-01-01T08:00:00Z", to: new Date().toISOString() });
wsr = wr.ok ? await weatherSeries(prisma, laLoc.id, wr.window, LA) : [];
// A year of window buckets by the day, so the count is the local days the two-day backfill
// touches plus the one fixed sample above. Usually that is three days and four points, but a
// run starting in the hour before local midnight lands the backfill on exactly two local days
// and gives three. The upper bound is what matters here: it says the series was bucketed at
// all rather than returned as forty-eight hourly rows.
check("длинное окно → погода в тех же корзинах, что показания (местная полночь/полдень)", wsr.length >= 3 && wsr.length <= 6 && wsr.every((pt) => { const [h, m] = localHM(pt.t); return (h === 0 || h === 12) && m === 0; }), wsr.map((pt) => pt.t).join(","));
const firstStamp = await prisma.weatherReading.findFirstOrThrow({ where: { locationId: laLoc.id }, orderBy: { measuredAt: "asc" } });
check("ручная запись погоды — дубль по штампу молча", (await insertWeather(prisma, laLoc.id, [{ at: firstStamp.measuredAt.getTime(), tempF: 1, code: null }])) === 0);

console.log("\n=== admin при единственной организации ===");
const dev = await prisma.user.findUniqueOrThrow({ where: { email: "dev@t.io" } });
const S3 = { admin: await session(dev) };
r = await listDistricts(S3.admin);
check("admin без явной организации попадает в единственную", r.ok && r.data.unassigned.length === 5, r.ok ? "" : `${r.code}`); // 3 seeded + the reopened Loc 4 + the LA one from the chart scenarios
r = await createDistrict(S3.admin, { name: "By admin" });
check("admin создаёт дистрикт в единственной организации", r.ok && r.data.name === "By admin");
r = await inviteUser(S3.admin, { email: "byadmin@t.io", role: "technician", locationIds: [L1.id] }, BASE);
check("admin приглашает в единственную организацию", r.ok && r.data.status === "invited");
r = await listTeam(S3.admin);
check("admin видит всех, кроме admin-ов", r.ok && !r.data.some((m: any) => m.role === "admin") && r.data.length >= 5);

console.log("\n=== чужая организация ===");
const org2 = await prisma.organization.create({ data: { name: "Other" } });
r = await listDistricts(S3.admin);
check("две организации → admin обязан назвать, какую → 400", !r.ok && r.status === 400 && r.code === "organization_required", `${r.code}`);
r = await listDistricts(S3.admin, org2.id);
check("…а с явной — работает", r.ok && r.data.districts.length === 0);
const foreign = await mkUser("f@t.io", "technician", org2.id);
r = await updateMember(S2.owner, foreign.id, { name: "hacked" });
check("чужой пользователь → 404, не 403", !r.ok && r.status === 404);
r = await deactivateMember(S2.owner, foreign.id);
check("деактивация чужого → 404", !r.ok && r.status === 404);
const foreignLoc = await prisma.location.create({ data: { name: "Theirs", address: "1", city: "X", state: "NJ", zip: "07601", lat: 0, lng: 0, organizationId: org2.id } });
r = await updateLocation(S2.owner, foreignLoc.id, { name: "mine now" }, pin);
check("чужой ресторан → 404", !r.ok && r.status === 404);
r = await listOrganization(S3.admin);
check("две организации → admin называет, какую → 400", !r.ok && r.status === 400 && r.code === "organization_required");
r = await listOrganization(S3.admin, org2.id);
check("…с явной admin видит её таблицу", r.ok && r.data.locations.length === 1);

console.log("\n=== алерты уходят в чат своей организации ===");
// Two customers, one with its own chat. A silent sensor at each opens an offline alert; the
// notifier here is the console one, which prints the chat it would have posted to.
const chatOrg = await prisma.organization.create({ data: { name: "Chat Org", telegramChatId: "-1009990001" } });
const mkSilent = async (orgId: string, name: string, eui: string) => {
  const l = await prisma.location.create({ data: { name, address: "1", city: "X", state: "CA", zip: "90000", lat: 0, lng: 0, organizationId: orgId } });
  const u = await prisma.unit.create({ data: { locationId: l.id, type: "walk_in_freezer", name: "WIF", rangeMinF: 0, rangeMaxF: 10 } });
  const sn = await prisma.sensor.create({ data: { devEui: eui, locationId: l.id, lastSeenAt: new Date(Date.now() - 6 * 3600_000) } });
  await prisma.sensorChannel.create({ data: { sensorId: sn.id, channel: 1, unitId: u.id } });
};
await mkSilent(chatOrg.id, "Chat Org Restaurant", "A8404100000000C1");
await mkSilent(org.id, "Default Chat Restaurant", "A8404100000000C2");
const said: string[] = [];
const before = console.log;
console.log = (...a: unknown[]) => { const line = String(a[0]); if (line.startsWith("[notify")) said.push(line); else before(...a); };
await runOfflineCheck();
await new Promise((res) => setTimeout(res, 300)); // notifications are fire-and-forget
console.log = before;
const toChatOrg = said.filter((l) => l.includes("Chat Org Restaurant"));
const toDefault = said.filter((l) => l.includes("Default Chat Restaurant"));
check("алерт ресторана со своим чатом ушёл в этот чат", toChatOrg.length > 0 && toChatOrg.every((l) => l.startsWith("[notify → -1009990001]")), said.join(" | "));
check("алерт ресторана без своего чата ушёл в общую группу, а не в чужой чат", toDefault.length > 0 && toDefault.every((l) => l.startsWith("[notify] ")), said.join(" | "));

console.log("\n=== мигающий датчик: одно сообщение на эпизод, не на каждый цикл ===");
// San Bernardino's walk-in sensor lost three packets in a row sixteen times in one day. Each
// silence opened an alert, the next uplink closed it, and the group got sixteen red messages
// and no green ones. One episode must cost one red and one green.
const flapLoc = await prisma.location.create({ data: { name: "Flap Restaurant", address: "1", city: "X", state: "CA", zip: "90000", lat: 0, lng: 0, organizationId: org.id } });
const flapUnit = await prisma.unit.create({ data: { locationId: flapLoc.id, type: "walk_in_freezer", name: "WIF", rangeMinF: 0, rangeMaxF: 10 } });
const flapSensor = await prisma.sensor.create({ data: { devEui: "A8404100000000F1", locationId: flapLoc.id, expectedIntervalSec: 300 } });
await prisma.sensorChannel.create({ data: { sensorId: flapSensor.id, channel: 1, unitId: flapUnit.id } });
// A second restaurant in the same organization, always healthy, so this one is never "location-wide"
const quietSensor = await prisma.sensor.create({ data: { devEui: "A8404100000000F2", locationId: flapLoc.id, expectedIntervalSec: 300, lastSeenAt: new Date() } });
const quietUnit = await prisma.unit.create({ data: { locationId: flapLoc.id, type: "walk_in_cooler", name: "WIC", rangeMinF: 33, rangeMaxF: 41 } });
await prisma.sensorChannel.create({ data: { sensorId: quietSensor.id, channel: 1, unitId: quietUnit.id } });

const heard: string[] = [];
const realLog = console.log;
const listen = () => { console.log = (...a: unknown[]) => { const line = String(a[0]); if (line.startsWith("[notify")) heard.push(line); else realLog(...a); }; };
const stop = async () => { await new Promise((res) => setTimeout(res, 300)); console.log = realLog; };
const mine = () => heard.filter((l) => l.includes("Flap Restaurant"));
const silentFor = (min: number) => prisma.sensor.update({ where: { id: flapSensor.id }, data: { lastSeenAt: new Date(Date.now() - min * 60_000) } });

// 20 минут тишины — три потерянных пакета подряд. Раньше это была тревога, теперь нет.
await silentFor(20);
listen();
await runOfflineCheck();
await stop();
check("три потерянных пакета подряд больше не тревога", mine().length === 0 && (await prisma.alert.count({ where: { unitId: flapUnit.id, type: "offline" } })) === 0, mine().join(" | "));

// 35 минут — настоящая тишина, одно красное сообщение
await silentFor(35);
listen();
await runOfflineCheck();
await stop();
check("полчаса тишины — тревога и одно сообщение", mine().length === 1 && mine()[0].includes("WIF"), mine().join(" | "));
const offAlert = await prisma.alert.findFirst({ where: { unitId: flapUnit.id, type: "offline" }, orderBy: { openedAt: "desc" } });
check("офлайн-тревога записана с кодом причины 31", offAlert?.error === 31, String(offAlert?.error));

// Датчик отозвался: одно зелёное
heard.length = 0;
await prisma.sensor.update({ where: { id: flapSensor.id }, data: { lastSeenAt: new Date() } });
listen();
await resolveOfflineForSensor(flapSensor.id);
await stop();
check("вернулся — одно зелёное сообщение", mine().length === 1, mine().join(" | "));

// И снова пропал в пределах получаса: тревога пишется, сообщение не уходит
heard.length = 0;
await silentFor(35);
listen();
await runOfflineCheck();
await stop();
const reopened = await prisma.alert.count({ where: { unitId: flapUnit.id, type: "offline", resolvedAt: null } });
check("повторный провал в пределах получаса — тревога есть, сообщения нет", mine().length === 0 && reopened === 1, mine().join(" | "));

// Его возвращение тоже молчит: мы не говорили, что он пропал
heard.length = 0;
await prisma.sensor.update({ where: { id: flapSensor.id }, data: { lastSeenAt: new Date() } });
listen();
await resolveOfflineForSensor(flapSensor.id);
await stop();
check("о чём не сообщали, о том и не отчитываемся", mine().length === 0, mine().join(" | "));
check("в истории при этом остались обе тревоги", (await prisma.alert.count({ where: { unitId: flapUnit.id, type: "offline" } })) === 2);

console.log("\n=== кондиционер судится по перепаду, а не по жаре в зале ===");
// An AC cannot be judged the way a freezer is: on a 100 °F afternoon a healthy unit will not
// hold 80 °F in a kitchen. What separates "hot day" from "broken" is the drop across the duct.
const acLoc = await prisma.location.create({ data: { name: "AC Restaurant", address: "1", city: "X", state: "CA", zip: "90000", lat: 0, lng: 0, timezone: LA, organizationId: org.id } });
const acUnit = await prisma.unit.create({ data: { locationId: acLoc.id, type: "ac", name: "AC1 - Kitchen", rangeMinF: 65, rangeMaxF: 80, alertMinF: 65, alertMaxF: 85 } });
const wifUnit = await prisma.unit.create({ data: { locationId: acLoc.id, type: "walk_in_freezer", name: "WIF", rangeMinF: 0, rangeMaxF: 10, alertMinF: -40, alertMaxF: 20 } });
const acSensor = await prisma.sensor.create({ data: { devEui: "A8404100000000F3", locationId: acLoc.id, expectedIntervalSec: 300 } });
await prisma.sensorChannel.create({ data: { sensorId: acSensor.id, channel: 1, unitId: acUnit.id } });
await prisma.sensorChannel.create({ data: { sensorId: acSensor.id, channel: 2, unitId: wifUnit.id } });

// Wall-clock times in the restaurant's own zone, so "working hours" means the same thing here
// as it does in production whenever this suite happens to run.
const today = zonedParts(Date.now(), LA);
const laAt = (h: number, mi: number) => new Date(zonedToUtcMs({ ...today, h, mi }, LA));
const acHeard: string[] = [];
const acLog = console.log;
const acListen = () => { console.log = (...a: unknown[]) => { const line = String(a[0]); if (line.startsWith("[notify")) acHeard.push(line); else acLog(...a); }; };
const acStop = async () => { await new Promise((res) => setTimeout(res, 300)); console.log = acLog; };
const acMine = () => acHeard.filter((l) => l.includes("AC Restaurant"));

/** Writes a stretch of readings for a unit and evaluates the last one, as ingest would. */
async function feed(unitId: string, from: Date, to: Date, everyMin: number, tempF: number, probeTempF: number | null, channel = 1) {
  let last = from;
  for (let t = from.getTime(); t <= to.getTime(); t += everyMin * 60_000) {
    last = new Date(t);
    await prisma.reading.create({ data: { unitId, sensorId: acSensor.id, channel, tempF, probeTempF, measuredAt: last } });
  }
  acListen();
  await processNewReading({ unitId, sensorId: acSensor.id, channel, tempF, measuredAt: last });
  await acStop();
}
const openOn = (unitId: string, type: "not_cooling" | "temp_out_of_range" | "offline") =>
  prisma.alert.count({ where: { unitId, type, resolvedAt: null } });
const clearAc = async () => { await prisma.alert.deleteMany({ where: { unitId: { in: [acUnit.id, wifUnit.id] } } }); await prisma.reading.deleteMany({ where: { unitId: { in: [acUnit.id, wifUnit.id] } } }); acHeard.length = 0; };

// Жарко в зале, но из дакта идёт холод: это рабочий кондиционер, сколько бы часов ни длилось
await feed(acUnit.id, laAt(10, 0), laAt(14, 0), 5, 92, 70);
check("жара в помещении при холодном дакте — не тревога", (await openOn(acUnit.id, "not_cooling")) === 0 && acMine().length === 0, acMine().join(" | "));

// Сорок минут без холода — ещё рано
await clearAc();
await feed(acUnit.id, laAt(13, 20), laAt(14, 0), 5, 84, 82);
check("сорок минут без холода — ещё не тревога", (await openOn(acUnit.id, "not_cooling")) === 0, acMine().join(" | "));

// Сорок пять — тревога, одно красное сообщение, и в нём оба числа
await clearAc();
await feed(acUnit.id, laAt(13, 15), laAt(14, 0), 5, 84, 82);
const acAlert = await prisma.alert.findFirst({ where: { unitId: acUnit.id, type: "not_cooling", resolvedAt: null } });
check("сорок пять минут без холода — тревога", acAlert !== null && acAlert.openedAt.getTime() === laAt(13, 15).getTime(), String(acAlert?.openedAt));
check("в тревоге записаны обе температуры на момент открытия", acAlert?.roomAtOpenF === 84 && acAlert?.ductAtOpenF === 82 && acAlert?.error === null, `${acAlert?.roomAtOpenF}/${acAlert?.ductAtOpenF}`);
check("в сообщении и комната, и дакт, и перепад", acMine().length === 1 && acMine()[0].includes("не холодит") && acMine()[0].includes("комната 84°F") && acMine()[0].includes("дакт 82°F") && acMine()[0].includes("разница 2°F"), acMine().join(" | "));

// Один хороший замер — ещё не выздоровление: компрессор, дёрнувшийся один раз, не починился
acHeard.length = 0;
await feed(acUnit.id, laAt(14, 5), laAt(14, 5), 5, 84, 64);
check("один замер с холодом тревогу не закрывает", (await openOn(acUnit.id, "not_cooling")) === 1 && acMine().length === 0, acMine().join(" | "));

// И вечерняя прохлада сама по себе тоже: комната остыла, а про кондиционер мы ничего не узнали
await feed(acUnit.id, laAt(14, 10), laAt(14, 40), 5, 74, 73);
check("остывшая комната тревогу не закрывает", (await openOn(acUnit.id, "not_cooling")) === 1);

// Час подряд с настоящим перепадом — вот теперь закрывается, одним зелёным
acHeard.length = 0;
await feed(acUnit.id, laAt(14, 45), laAt(15, 45), 5, 84, 64);
check("час холода подряд — тревога закрыта и одно зелёное сообщение", (await openOn(acUnit.id, "not_cooling")) === 0 && acMine().length === 1 && acMine()[0].includes("снова холодит"), acMine().join(" | "));
const acClosed = await prisma.alert.findFirst({ where: { unitId: acUnit.id, type: "not_cooling" }, orderBy: { openedAt: "desc" } });
check("и обе температуры на момент закрытия", acClosed?.roomAtCloseF === 84 && acClosed?.ductAtCloseF === 64, `${acClosed?.roomAtCloseF}/${acClosed?.ductAtCloseF}`);

// И сразу же снова встал: до следующей тревоги надо снова отработать свои 45 минут
acHeard.length = 0;
await feed(acUnit.id, laAt(15, 50), laAt(16, 10), 5, 84, 82);
check("сразу после восстановления тревога не возвращается", (await openOn(acUnit.id, "not_cooling")) === 0 && acMine().length === 0, acMine().join(" | "));

// Замороженный счётчик: сорок минут аварии, один прохладный замер, и ещё десять минут аварии
await clearAc();
await feed(acUnit.id, laAt(13, 0), laAt(13, 40), 5, 84, 82);
check("сорок минут аварии — тревоги пока нет", (await openOn(acUnit.id, "not_cooling")) === 0);
await feed(acUnit.id, laAt(13, 45), laAt(13, 45), 5, 74, 73);
acHeard.length = 0;
await feed(acUnit.id, laAt(13, 50), laAt(14, 0), 5, 84, 82);
check("прохладная комната счётчик замораживает, а не обнуляет", (await openOn(acUnit.id, "not_cooling")) === 1, acMine().join(" | "));

// Сломался днём — и остаётся красным всю ночь, до утра
await clearAc();
await feed(acUnit.id, laAt(13, 15), laAt(14, 0), 5, 84, 82);
check("тревога открыта днём", (await openOn(acUnit.id, "not_cooling")) === 1);
acHeard.length = 0;
const night = new Date(addZonedDays(laAt(1, 0).getTime(), 1, LA));
await prisma.reading.create({ data: { unitId: acUnit.id, sensorId: acSensor.id, channel: 1, tempF: 68, probeTempF: 67, measuredAt: night } });
acListen();
await processNewReading({ unitId: acUnit.id, sensorId: acSensor.id, channel: 1, tempF: 68, measuredAt: night });
await acStop();
check("закрытие ресторана не закрывает тревогу", (await openOn(acUnit.id, "not_cooling")) === 1 && acMine().length === 0, acMine().join(" | "));

// Ночью не судим вообще
await clearAc();
await feed(acUnit.id, laAt(2, 0), laAt(4, 0), 5, 95, 94);
check("в нерабочее время тревога не поднимается", (await openOn(acUnit.id, "not_cooling")) === 0 && acMine().length === 0, acMine().join(" | "));

// Дыра в данных не обнуляет отсчёт: пакеты теряются здесь каждый день
await clearAc();
for (const t of [laAt(13, 0), laAt(13, 5), laAt(13, 10), laAt(13, 45), laAt(13, 50), laAt(13, 55), laAt(14, 0)]) {
  await prisma.reading.create({ data: { unitId: acUnit.id, sensorId: acSensor.id, channel: 1, tempF: 84, probeTempF: 82, measuredAt: t } });
}
acListen();
await processNewReading({ unitId: acUnit.id, sensorId: acSensor.id, channel: 1, tempF: 84, measuredAt: laAt(14, 0) });
await acStop();
const gapAlert = await prisma.alert.findFirst({ where: { unitId: acUnit.id, type: "not_cooling", resolvedAt: null } });
check("потерянные пакеты не обнуляют отсчёт", gapAlert !== null && gapAlert.openedAt.getTime() === laAt(13, 0).getTime(), String(gapAlert?.openedAt));

// Кондиционер больше не поднимает температурную тревогу, даже далеко за пределами диапазона
await clearAc();
await feed(acUnit.id, laAt(10, 0), laAt(14, 0), 5, 99, 70);
check("кондиционер больше не поднимает temp_out_of_range", (await openOn(acUnit.id, "temp_out_of_range")) === 0);

// Уиттиер, AC2, 22 окт: прохладная комната при холодном дакте не должна запирать счётчик
await clearAc();
await feed(acUnit.id, laAt(13, 15), laAt(14, 0), 5, 84, 82);
check("авария открылась", (await openOn(acUnit.id, "not_cooling")) === 1);
acHeard.length = 0;
await feed(acUnit.id, laAt(14, 5), laAt(15, 10), 5, 72.3, 46.6);
check("час холода при прохладной комнате — тревога закрыта", (await openOn(acUnit.id, "not_cooling")) === 0, acMine().join(" | "));
const acRowsBefore = await prisma.alert.count({ where: { unitId: acUnit.id, type: "not_cooling" } });
await feed(acUnit.id, laAt(15, 15), laAt(15, 40), 5, 72.3, 46.6);
const acRowsAfter = await prisma.alert.count({ where: { unitId: acUnit.id, type: "not_cooling" } });
check("и не открывается заново следующим замером", (await openOn(acUnit.id, "not_cooling")) === 0 && acRowsAfter === acRowsBefore, `строк было ${acRowsBefore}, стало ${acRowsAfter}`);

// Перегретый щуп при жаре — не отопление, а неработающий юнит (Санжар, 20 окт)
await clearAc();
acHeard.length = 0;
await feed(acUnit.id, laAt(13, 15), laAt(14, 0), 5, 80, 100);
check("горячий дакт при жаре — тревога, а не «отопление»", (await openOn(acUnit.id, "not_cooling")) === 1, acMine().join(" | "));

// А настоящее отопление — холодная комната и тёплый дакт — счётчик не трогает
await clearAc();
await feed(acUnit.id, laAt(9, 0), laAt(10, 0), 5, 68, 92);
check("холодная комната с тёплым дактом — отопление, тревоги нет", (await openOn(acUnit.id, "not_cooling")) === 0);

// Щуп вывалился из гнезда: датчик жив и шлёт, но верить ему нельзя
await clearAc();
await feed(acUnit.id, laAt(13, 0), laAt(13, 0), 5, 84, 150);
check("один замер с отключённым щупом — ещё не повод", (await openOn(acUnit.id, "offline")) === 0);
acHeard.length = 0;
await feed(acUnit.id, laAt(13, 5), laAt(13, 5), 5, 84, 150);
const dead = await prisma.alert.findFirst({ where: { unitId: acUnit.id, type: "offline", resolvedAt: null } });
check("два подряд — офлайн с кодом 21", dead?.error === 21, String(dead?.error));
check("и сообщение говорит причину, а не «не выходит на связь»", acMine().length === 1 && acMine()[0].includes("щуп отключён") && !acMine()[0].includes("не выходит на связь"), acMine().join(" | "));

// Пока показания бредовые, приход пакета ничего не закрывает
await feed(acUnit.id, laAt(13, 10), laAt(13, 10), 5, 84, 150);
check("новый пакет с тем же бредом тревогу не закрывает", (await openOn(acUnit.id, "offline")) === 1);

// Один нормальный замер — ещё не выход
await feed(acUnit.id, laAt(13, 15), laAt(13, 15), 5, 84, 68);
check("один нормальный замер — ещё не выход из офлайна", (await openOn(acUnit.id, "offline")) === 1);

// Два подряд — выход
acHeard.length = 0;
await feed(acUnit.id, laAt(13, 20), laAt(13, 20), 5, 84, 68);
const back = await prisma.alert.findFirst({ where: { unitId: acUnit.id, type: "offline" }, orderBy: { openedAt: "desc" } });
check("два нормальных подряд — офлайн закрыт", (await openOn(acUnit.id, "offline")) === 0 && back?.roomAtCloseF === 84, `${back?.roomAtCloseF}`);

// Невозможное значение комнаты — свой код
await clearAc();
await feed(acUnit.id, laAt(14, 0), laAt(14, 5), 5, 12, 68);
const impossible = await prisma.alert.findFirst({ where: { unitId: acUnit.id, type: "offline", resolvedAt: null } });
check("невозможные показания — офлайн с кодом 41", impossible?.error === 41, String(impossible?.error));

// Пока датчику не верят, перепад не считается и тревога «не холодит» не открывается
await clearAc();
await feed(acUnit.id, laAt(12, 0), laAt(14, 0), 5, 199, 199);
check("пока показаниям не верят, «не холодит» не поднимается", (await openOn(acUnit.id, "not_cooling")) === 0 && (await openOn(acUnit.id, "offline")) === 1);

// А морозильник живёт по прежнему правилу, нетронутым
await clearAc();
await feed(wifUnit.id, laAt(12, 0), laAt(14, 0), 5, 25, null);
check("морозильник по-прежнему судится по своей температуре", (await openOn(wifUnit.id, "temp_out_of_range")) === 1, acMine().join(" | "));
const wifAlert = await prisma.alert.findFirst({ where: { unitId: wifUnit.id, type: "temp_out_of_range" } });
check("у холодильной тревоги тоже записана температура, но без дакта", wifAlert?.roomAtOpenF === 25 && wifAlert?.ductAtOpenF === null, `${wifAlert?.roomAtOpenF}/${wifAlert?.ductAtOpenF}`);
check("и ни одной not_cooling на холодильном оборудовании", (await prisma.alert.count({ where: { unitId: wifUnit.id, type: "not_cooling" } })) === 0);

console.log("\n=== холодильное оборудование: два часа на вход, два на выход ===");
// Карточка клиента от 26 окт: тревога только если держится выше линии два часа подряд, и
// снимается только если два часа подряд держалась ниже. Оттайка пересекает линию на двадцать
// минут несколько раз в неделю — раньше каждая такая была сообщением. Сама линия у морозильника
// 20 °F: 26 окт её подняли до 29, на следующий день вернули. Два часа остались, и фильтрует
// именно они, так что сценарий ходит заведомо далеко от линии с обеих сторон.
const coldUnit = await prisma.unit.create({
  data: { locationId: acLoc.id, type: "walk_in_freezer", name: "WIF two-hour", rangeMinF: 0, rangeMaxF: 10, alertMinF: -40, alertMaxF: 20 },
});
await prisma.sensorChannel.create({ data: { sensorId: acSensor.id, channel: 3, unitId: coldUnit.id } });
const coldOpen = () => prisma.alert.count({ where: { unitId: coldUnit.id, type: "temp_out_of_range", resolvedAt: null } });
const coldRows = () => prisma.alert.count({ where: { unitId: coldUnit.id, type: "temp_out_of_range" } });

// Оттайка: сорок минут выше линии и обратно — молчим
await feed(coldUnit.id, laAt(10, 0), laAt(10, 40), 5, 34, null, 3);
check("оттайка на сорок минут выше линии — не тревога", (await coldOpen()) === 0);
await feed(coldUnit.id, laAt(10, 45), laAt(11, 0), 5, -5, null, 3);

// Настоящая авария: два часа подряд
await feed(coldUnit.id, laAt(12, 0), laAt(13, 55), 5, 34, null, 3);
check("час пятьдесят пять выше линии — ещё не тревога", (await coldOpen()) === 0);
acHeard.length = 0;
await feed(coldUnit.id, laAt(14, 0), laAt(14, 0), 5, 34, null, 3);
check("ровно два часа — тревога и одно сообщение", (await coldOpen()) === 1 && acMine().length === 1, acMine().join(" | "));

// Вернулось под линию — но часа мало
await feed(coldUnit.id, laAt(14, 5), laAt(15, 5), 5, 2, null, 3);
check("час под линией — тревога ещё держится", (await coldOpen()) === 1);

// Два часа под линией — снимается
//
// Зелёное сообщение здесь не проверяем, и это ограничение сценария, а не поведения. Остыв
// уведомлений у холодильного оборудования считается по настоящим часам от момента доставки
// красного, а сценарий проигрывает сутки за секунду — в проде между открытием и закрытием
// минимум четыре часа, и остыв в тридцать минут не может сработать вовсе.
acHeard.length = 0;
await feed(coldUnit.id, laAt(15, 10), laAt(16, 5), 5, 2, null, 3);
check("два часа под линией — тревога снята", (await coldOpen()) === 0);

// И не открывается заново от того же прогона
const coldBefore = await coldRows();
await feed(coldUnit.id, laAt(16, 10), laAt(16, 30), 5, 2, null, 3);
check("после снятия заново не открывается", (await coldOpen()) === 0 && (await coldRows()) === coldBefore, `строк было ${coldBefore}`);

console.log(`\n${failed === 0 ? "✓" : "✗"} прошло ${passed}, упало ${failed}`);
await wipe();
console.log("база очищена; локальные данные: npx prisma db seed && npm run locations:setup && npm run test:accounts");
await prisma.$disconnect();
process.exit(failed ? 1 : 0);
