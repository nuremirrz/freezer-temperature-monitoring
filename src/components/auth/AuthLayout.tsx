import Image from "next/image";
import QimbyMark from "../QimbyMark";

/** The wordmark and what the product is, as the marketing site writes it. */
function BrandLockup() {
  return (
    <div className="flex items-center gap-3">
      <QimbyMark size={38} />
      <span>
        <span className="block text-sm leading-tight font-bold tracking-[0.06em]">
          QIMBY<span className="text-accent">.</span>
        </span>
        <span className="block text-[11px] text-muted">Equipment Health Monitoring</span>
      </span>
    </div>
  );
}

/**
 * Qimby himself, on the soft disc the marketing site puts behind him. The image is
 * decorative — the headline next to it says the same thing — so it carries no alt text.
 */
function Mascot({ className }: { className: string }) {
  return (
    <div className={`relative shrink-0 ${className}`}>
      <div
        aria-hidden
        className="absolute top-[37%] left-1/2 aspect-square w-[133%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,#e1e9fb_0%,#edf1fb_62%,rgba(237,241,251,0)_73%)]"
      />
      <Image
        src="/qimby-mascot.png"
        alt=""
        width={431}
        height={900}
        // The source is a 480 kB PNG; next/image re-encodes it to a ~65 kB WebP. Below lg
        // the mascot is not rendered at all, and `hidden` alone would still fetch it — the
        // first clause makes the browser (and the preload `priority` adds) take the
        // smallest candidate in the srcset there instead.
        sizes="(min-width: 1024px) 200px, 16px"
        priority
        className="relative h-full w-auto"
      />
    </div>
  );
}

/** Everything is fine right now — the promise the product makes, in one line. */
function HealthPill() {
  return (
    <span className="mt-5 inline-flex items-center gap-2 rounded-full bg-panel py-1.5 pr-4 pl-3 text-xs font-medium shadow-[0_1px_3px_rgba(16,24,40,0.08)]">
      <span className="size-2 rounded-full bg-ok" />
      All equipment healthy
    </span>
  );
}

export default function AuthLayout({
  headline,
  subtext,
  children,
}: {
  headline: [string, string];
  subtext: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-page">
      <header className="mx-auto w-full max-w-[1024px] px-5 pt-6 sm:px-6">
        <BrandLockup />
      </header>

      <main className="mx-auto flex w-full max-w-[1024px] flex-1 flex-col items-center justify-center gap-8 px-5 py-8 sm:px-6 lg:flex-row lg:gap-12 lg:py-10">
        {/* Mascot and promise. Below lg the form matters more than the pitch: the mascot
            goes and only the headline stays, above the card. */}
        <div className="flex flex-col items-center gap-4 text-center lg:flex-1 lg:flex-row lg:justify-center lg:gap-[72px] lg:text-left">
          <Mascot className="hidden h-[330px] lg:block xl:h-[383px]" />
          <div>
            <h1 className="text-xl leading-tight font-bold tracking-tight lg:text-3xl lg:leading-[1.13]">
              {headline[0]}
              <br />
              {headline[1]}
            </h1>
            <p className="mt-3 hidden max-w-[255px] text-sm leading-5 text-muted lg:block">
              {subtext}
            </p>
            <div className="hidden lg:block">
              <HealthPill />
            </div>
          </div>
        </div>

        <div className="w-full max-w-[320px] rounded-2xl border border-line bg-panel p-6 shadow-sm">
          {children}
        </div>
      </main>

      <footer className="px-5 py-5 text-center text-xs text-faint sm:px-6 md:text-left">
        <span className="mx-auto block w-full max-w-[1024px]">© 2026 Qimby</span>
      </footer>
    </div>
  );
}
