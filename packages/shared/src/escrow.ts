export const steps = [
  "create",
  "fund",
  "accept",
  "assign",
  "approve",
  "claim",
  "release",
  "expire",
  "reset",
] as const;
export type EscrowStep = (typeof steps)[number];
export interface Receipt {
  sender: string;
  held: string;
  fee: string;
  net: string;
  asset: string;
  receiver: string | null;
  milestones: number;
  approved: number;
  released: boolean;
  blocked: number[];
  time: number;
}

export interface Trial {
  next: EscrowStep;
  revision: string;
  contract: string;
  amount: string;
  source: string;
  verifier: string;
  verifierVersion: number;
  receiver: string | null;
  version: number | null;
  expires: number;
  report: Receipt | null;
  invite: string | null;
}

// The same exact terms must be present on both sides of the browser boundary.
// Invitation possession never substitutes for a linked wallet signature.
export function escrowConsent(
  site: string,
  wallet: string,
  view: Trial,
  op: EscrowStep,
  amount: string,
  invite: string | null,
) {
  return JSON.stringify([
    "Peep local TW multi-release v2",
    site,
    wallet,
    view.contract,
    view.revision,
    view.next,
    op,
    "nico_demo",
    "202",
    view.source,
    view.verifier,
    view.verifierVersion,
    view.receiver,
    view.version,
    view.expires,
    view.report?.asset ?? "local SAC",
    amount,
    "30bps",
    invite,
  ]);
}
