"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AttributionControl, MapContainer, TileLayer, Marker, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { LocationStatus } from "@/lib/api";
import { useLiveStore } from "@/store/useLiveStore";

/**
 * One service, drawn twice, because its coverage changes with zoom.
 *
 * From z9 up these tiles are PNGs covering US land only: the sea is transparent, and the
 * mosaic has opaque-white holes punched in it -- one of them sits in the Pacific off San
 * Diego, squarely inside the view that fits every restaurant. At z8 and below the same
 * service answers with opaque JPEGs of the whole globe, bathymetry included.
 *
 * So BASE is pinned to z8 and upscaled to fill whatever is behind: sea, and anywhere the
 * detailed mosaic has nothing to say. DETAIL is drawn only from z11 up, where the camera is
 * closing on a restaurant and the mosaic is solid. The overview comes out seamless, and a
 * picked location still gets sharp aerial detail.
 *
 * Public domain, being a work of the US government, so this needs no key, no billing and no
 * per-tile cap -- and every restaurant we monitor is inside its coverage.
 */
const USGS_IMAGERY =
  "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}";

const USGS_ATTRIBUTION =
  'Imagery courtesy of the <a href="https://www.usgs.gov/programs/national-geospatial-program/national-map" target="_blank" rel="noreferrer">USGS National Map</a>';

const STATUS_COLOR: Record<LocationStatus, string> = {
  normal: "#16a34a",
  alert: "#e5484d",
  offline: "#98a2b3",
};

const GLYPH: Record<LocationStatus, string> = {
  normal:
    '<path d="M4.5 9.5l3 3 6-6.5" stroke="white" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  alert:
    '<path d="M9 4.5v5.5" stroke="white" stroke-width="2.2" stroke-linecap="round"/><circle cx="9" cy="13" r="1.4" fill="white"/>',
  offline: '<path d="M4.5 9h9" stroke="white" stroke-width="2.2" stroke-linecap="round"/>',
};

/**
 * Status is carried by colour, so a pin that blends into the tile behind it loses the
 * one thing it is there to say. The grey basemap this map used to draw made that easy:
 * every pin sat on near-white. Satellite imagery does not -- "normal" green lands on
 * lawns and tree cover, "offline" grey lands on asphalt and flat roofs, and a white
 * border alone vanishes against concrete and the bright roofs of the retail parks these
 * restaurants sit in.
 *
 * So the edge is three layers, not one, and every pin gets all three: a white border, a
 * dark hairline just outside it, and a drop shadow. Whatever the tile does, one of the
 * white and the hairline is always contrasting against it, so the outline holds and the
 * fill colour stays readable as colour. The status colours themselves are untouched --
 * they are the same tokens the legend and the rest of the app use, and the legend would
 * start lying if the map quietly drew its own shades.
 */
function markerIcon(status: LocationStatus, selected: boolean) {
  const size = selected ? 36 : 28;
  const color = STATUS_COLOR[status];
  // Painted first to last, so the hairline stays on top of the selection halo: white
  // border, 1.5px of dark, then the halo's remaining spread, then the shadow.
  const halo = selected ? `0 0 0 6px ${color}55,` : "";
  const shadow = `box-shadow:0 0 0 1.5px rgba(16,24,40,.55),${halo}0 2px 8px rgba(0,0,0,.45);`;
  return L.divIcon({
    className: "map-marker",
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${color};border:3px solid #fff;${shadow}display:flex;align-items:center;justify-content:center;">
      <svg width="${size * 0.58}" height="${size * 0.58}" viewBox="0 0 18 18">${GLYPH[status]}</svg>
    </div>`,
  });
}

/**
 * A restaurant with nothing installed yet is not a status, and drawing it as one was the
 * problem. It carries "offline" -- nothing reports, because there is nothing to report -- so
 * it came out the same grey as a freezer that has genuinely gone quiet, and, being offline,
 * it was lifted above every restaurant we are actually watching. There are dozens of them
 * against a handful of the other kind, so the map filled with grey discs and the working
 * restaurants vanished underneath: on the day this was written the summary read "Offline 0"
 * over a map that was nothing but grey, with both healthy restaurants buried.
 *
 * So these get a ring instead of a disc, smaller than the rest, with the imagery showing
 * through the middle. It reads as a place we know about and are not yet watching, and it
 * cannot be mistaken for any of the three states the legend names. The list already says
 * this in words on the row ("Awaiting install"); this is that label's shape on the map.
 */
function awaitingInstallIcon(selected: boolean) {
  const size = selected ? 22 : 18;
  // A dark hairline on both sides of the white ring, so the ring holds its shape whether the
  // tile under it is a bright roof or dark tree cover.
  const halo = selected ? "0 0 0 5px rgba(255,255,255,.3)," : "";
  const shadow = `box-shadow:0 0 0 1.5px rgba(16,24,40,.5),inset 0 0 0 1.5px rgba(16,24,40,.4),${halo}0 1px 4px rgba(0,0,0,.35);`;
  return L.divIcon({
    className: "map-marker",
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:transparent;border:2.5px solid rgba(255,255,255,.92);${shadow}"></div>`,
  });
}

/**
 * Everything that moves the camera, in one place, because it all waits on the same thing:
 * a container Leaflet has measured at a real size.
 *
 * Leaflet measures the container once, when the map is created, and keeps that size until
 * something calls `invalidateSize()`. On a phone this map is created inside a `display:none`
 * column -- the locations screen shows the list there until a restaurant is picked -- so the
 * map starts life 0x0. Every camera calculation divides by the viewport, so a 0x0 map yields
 * NaN, and `flyTo` turns that into `Invalid LatLng object: (NaN, NaN)`, thrown out of the
 * effect. React has no boundary to catch it, so the whole app goes to the error page: the
 * bug was tapping a restaurant on a phone, because React revealed the column and ran the
 * effect in the same commit, while Leaflet still held the 0x0 it measured when hidden.
 *
 * So nothing moves until the container has been measured at a real size, and gaining one
 * (the column appears, the phone is turned) re-runs the move with honest numbers.
 */
function MapCamera({ selectedId }: { selectedId?: string }) {
  const map = useMap();
  const locations = useLiveStore((s) => s.locations);
  // Starts false even on a wide screen: the observer reports the real size before the first
  // paint, so the camera is at most one frame late and never works from a size it guessed.
  const [sized, setSized] = useState(false);

  useEffect(() => {
    const measure = () => {
      map.invalidateSize();
      const { x, y } = map.getSize();
      setSized(x > 0 && y > 0);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(map.getContainer());
    return () => ro.disconnect();
  }, [map]);

  // Fit every pin while nothing is picked, so any set of locations is visible without panning
  useEffect(() => {
    if (!sized || selectedId || locations.length === 0) return;
    const bounds = L.latLngBounds(locations.map((l) => [l.lat, l.lng] as [number, number]));
    map.fitBounds(bounds, { padding: [70, 70], maxZoom: 12 });
  }, [sized, selectedId, locations, map]);

  // ...and fly to the one that is
  useEffect(() => {
    if (!sized) return;
    const loc = locations.find((l) => l.id === selectedId);
    if (!loc) return;
    // Offset the centre so the marker clears the floating panel on wide viewports
    const zoom = Math.max(map.getZoom(), 12);
    const offset = map.getSize().x >= 768 ? 230 : 0;
    const point = map.project([loc.lat, loc.lng], zoom).subtract(L.point(offset, 0));
    map.flyTo(map.unproject(point, zoom), zoom, { duration: 0.8 });
  }, [sized, selectedId, locations, map]);

  return null;
}

export default function MapView({ selectedId }: { selectedId?: string }) {
  const router = useRouter();
  const locations = useLiveStore((s) => s.locations);

  return (
    <div className="absolute inset-0 z-0">
      <MapContainer
        center={[40.8, -74.09]}
        zoom={11}
        zoomControl
        // Leaflet's own attribution control would land bottom-right, under the legend;
        // it is added below instead, where it clears both the legend and the phone's
        // map/list button.
        attributionControl={false}
        className="h-full w-full"
      >
        {/* The globe, upscaled from z8, under everything. Carries the credit for both. */}
        <TileLayer
          url={USGS_IMAGERY}
          attribution={USGS_ATTRIBUTION}
          maxNativeZoom={8}
          maxZoom={18}
          zIndex={1}
        />
        {/*
          The detailed mosaic. Native tiles stop at z16 -- z17 is a 404 from the service, not
          a blank tile -- so the cap stays where the old basemap had it and Leaflet upscales
          past it. Zoom still runs to 18 because the camera leans on those zooms to frame a
          selected pin.
        */}
        <TileLayer
          url={USGS_IMAGERY}
          minZoom={11}
          maxNativeZoom={16}
          maxZoom={18}
          zIndex={2}
        />
        <AttributionControl position="bottomleft" prefix={false} />
        <MapCamera selectedId={selectedId} />

        {locations.map((loc) => {
          const awaiting = loc.unitsTotal === 0;
          return (
            <Marker
              key={loc.id}
              position={[loc.lat, loc.lng]}
              icon={
                awaiting
                  ? awaitingInstallIcon(loc.id === selectedId)
                  : markerIcon(loc.status, loc.id === selectedId)
              }
              /*
                Leaflet stacks markers by latitude and adds this on top, so these numbers only
                decide who wins where pins actually overlap -- which is the retail parks of the
                Los Angeles basin, and exactly where it matters. A restaurant waiting for its
                sensors goes under everything: it is the one pin on this map that nobody needs
                to see, and there are more of them than of every other kind put together.
              */
              zIndexOffset={
                awaiting ? -500 : loc.status === "alert" ? 200 : loc.status === "offline" ? 100 : 0
              }
              eventHandlers={{ click: () => router.push(`/locations/${loc.id}`) }}
            />
          );
        })}
      </MapContainer>

      {/* Legend — top-right on phones so it clears the map/list toggle */}
      <div className="absolute top-4 right-4 z-[1000] rounded-xl bg-panel/95 px-3 py-2 ring-1 shadow-lg ring-ink/10 md:top-auto md:bottom-4 md:px-4 md:py-3">
        <div className="flex flex-col gap-2 text-xs font-medium text-ink-soft">
          <div className="flex items-center gap-2">
            <span className="size-2.5 rounded-full bg-ok" /> Normal
          </div>
          <div className="flex items-center gap-2">
            <span className="size-2.5 rounded-full bg-alert" /> Alert
          </div>
          <div className="flex items-center gap-2">
            <span className="size-2.5 rounded-full bg-offline" /> Offline
          </div>
          {/* A ring, not a dot: the same difference the map draws. Amber, not grey, to match the
              label and the icon the list gives this state -- one colour for it across the app.
              The pin itself stays white, because it has to hold against satellite imagery and
              this swatch does not: it sits on the legend's own panel. */}
          <div className="flex items-center gap-2">
            <span className="size-2.5 rounded-full border-2 border-warn" /> Awaiting install
          </div>
        </div>
      </div>
    </div>
  );
}
