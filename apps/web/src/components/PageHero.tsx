import { Navbar } from "./Navbar";

interface PageHeroProps {
  eyebrow: string;
  title: string;
  subtitle: string;
  onNavigate: (path: string) => void;
}

export function PageHero({ eyebrow, title, subtitle, onNavigate }: PageHeroProps) {
  return (
    <section className="bg-gradient-to-b from-[#0E3A7A] via-[#123C78] to-[#174A94] text-white">
      <Navbar onNavigate={onNavigate} variant="overlay" />
      <div className="ek-container pt-12 pb-16 md:pt-16 md:pb-20">
        <p className="font-mono-tech text-[12px] font-medium uppercase tracking-[0.08em] text-[#93C5FD]">
          {eyebrow}
        </p>
        <h1 className="mt-3 max-w-[780px] font-display text-[34px] leading-[1.1] font-semibold tracking-[-0.03em] sm:text-[46px] md:text-[52px]">
          {title}
        </h1>
        <p className="mt-5 max-w-[640px] text-[16px] leading-[1.65] text-white/85 md:text-[17.5px]">
          {subtitle}
        </p>
      </div>
    </section>
  );
}
