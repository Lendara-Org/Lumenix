import type { AuthStore } from "./auth/store.ts";
import type { OrderStore } from "./orders/store.ts";
import type { MentionStore } from "./bot/store.ts";

export type Storage<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => infer R
    ? (...args: A) => R | Promise<R>
    : never;
};
export type OrderQueue = Storage<
  Omit<
    OrderStore,
    | "linkVault"
    | "setPayee"
    | "payees"
    | "xUserOf"
    | "demo"
    | "demoRequest"
    | "unfinishedDemo"
    | "history"
    | "unlinkX"
    | "linkedAuthor"
  >
>;
export interface AuthBackend {
  auth: Storage<Omit<AuthStore, "finishXLogin">>;
  accounts: Storage<Pick<OrderStore, "unlinkX" | "history" | "payees" | "setPayee">>;
  /** False while the database cannot keep the names of recipients. */
  payments: () => boolean | Promise<boolean>;
  link: (
    token: string,
    state: string,
    wallet: string,
    id: string,
    vault: string,
    generation: number,
    handle: string,
  ) => void | Promise<void>;
  reserveIdentity: () => void | Promise<void>;
}
export type BotBackend = Storage<Omit<MentionStore, "reserve">> & {
  reserve(
    kind: "read" | "identity" | "reply",
    units: number,
    limit: number,
  ): ((actual: number) => void) | Promise<(actual: number) => Promise<void>>;
};
