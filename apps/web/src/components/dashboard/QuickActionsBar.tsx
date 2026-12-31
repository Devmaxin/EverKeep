import { Button } from "../ui/Button";

interface QuickActionsBarProps {
  hasVault: boolean;
  onNavigate: (path: string) => void;
}

export function QuickActionsBar({ hasVault, onNavigate }: QuickActionsBarProps) {
  if (!hasVault) {
    return (
      <div className="flex flex-wrap gap-2.5">
        <Button size="sm" onClick={() => onNavigate("/app/setup")}>
          Create your vault
        </Button>
        <Button size="sm" variant="secondary" onClick={() => onNavigate("/app/settings")}>
          Settings
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onNavigate("/docs")}>
          Documentation
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap gap-2.5">
      <Button size="sm" variant="secondary" onClick={() => onNavigate("/app/setup")}>
        View vault
      </Button>
      <Button size="sm" variant="secondary" onClick={() => onNavigate("/app/beneficiaries")}>
        Beneficiaries
      </Button>
      <Button size="sm" variant="secondary" onClick={() => onNavigate("/app/deposit")}>
        Deposit
      </Button>
      <Button size="sm" variant="secondary" onClick={() => onNavigate("/app/withdraw")}>
        Withdraw
      </Button>
      <Button size="sm" variant="secondary" onClick={() => onNavigate("/app/check-in")}>
        Check in
      </Button>
      <Button size="sm" variant="ghost" onClick={() => onNavigate("/app/settings")}>
        Settings
      </Button>
    </div>
  );
}
