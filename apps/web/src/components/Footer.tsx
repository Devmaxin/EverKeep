import { Logo } from "./Logo";

interface FooterProps {
  onNavigate: (path: string) => void;
}

export function Footer({ onNavigate }: FooterProps) {
  const go = (e: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    if (href.startsWith("/#")) {
      e.preventDefault();
      const id = href.slice(2);
      const el = document.getElementById(id);
      if (el) el.scrollIntoView({ behavior: "smooth" });
      else {
        onNavigate("/");
        setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth" }), 80);
      }
      return;
    }
    if (href.startsWith("/")) {
      e.preventDefault();
      onNavigate(href);
    }
  };

  return (
    <footer className="border-t border-[#E2E8F2] bg-white py-14">
      <div className="ek-container">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div>
            <Logo />
            <p className="mt-4 max-w-[300px] text-[14px] leading-relaxed text-[#5B6B86]">
              A confidential family financial-protection vault built on BNB Smart Chain Testnet and Zama FHE.
            </p>
            <p className="mt-4 text-[12px] text-[#8A97AE]">
              Testnet preview · Mock assets only · Chain ID 97
            </p>
          </div>

          <div>
            <h4 className="text-[13px] font-semibold text-[#17233B]">Product</h4>
            <ul className="mt-3 space-y-2.5 text-[14px] text-[#5B6B86]">
              <li><a href="/#problem" onClick={(e) => go(e, "/#problem")} className="hover:text-[#17233B]">About</a></li>
              <li><a href="/how-it-works" onClick={(e) => go(e, "/how-it-works")} className="hover:text-[#17233B]">How it works</a></li>
              <li><a href="/privacy" onClick={(e) => go(e, "/privacy")} className="hover:text-[#17233B]">Privacy and security</a></li>
            </ul>
          </div>

          <div>
            <h4 className="text-[13px] font-semibold text-[#17233B]">Resources</h4>
            <ul className="mt-3 space-y-2.5 text-[14px] text-[#5B6B86]">
              <li><a href="/docs" onClick={(e) => go(e, "/docs")} className="hover:text-[#17233B]">Documentation</a></li>
              <li><a href="/faq" onClick={(e) => go(e, "/faq")} className="hover:text-[#17233B]">FAQ</a></li>
              <li><a href="/demo" onClick={(e) => go(e, "/demo")} className="hover:text-[#17233B]">Demo</a></li>
            </ul>
          </div>

          <div>
            <h4 className="text-[13px] font-semibold text-[#17233B]">Access</h4>
            <ul className="mt-3 space-y-2.5 text-[14px] text-[#5B6B86]">
              <li><a href="/app" onClick={(e) => go(e, "/app")} className="hover:text-[#17233B]">Open App</a></li>
              <li><a href="/beneficiary" onClick={(e) => go(e, "/beneficiary")} className="hover:text-[#17233B]">Beneficiary Inspection</a></li>
              <li>
                <a
                  href="https://testnet.bscscan.com/address/0x30a904308e8bd903E236E93B4E09342B0A09D08F"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-[#17233B]"
                >
                  BscScan Testnet Factory
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-col items-start justify-between gap-3 border-t border-[#EEF2F8] pt-6 text-[12.5px] text-[#8A97AE] sm:flex-row sm:items-center">
          <span>© {new Date().getFullYear()} Everkeep. Built for the BNB Chain Privacy Hackathon.</span>
          <span>Powered by Zama FHEVM &amp; ERC-7984</span>
        </div>
      </div>
    </footer>
  );
}
