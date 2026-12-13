"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import Dexie from "dexie";
import { toast } from "sonner";
import { bindAccount } from "@/db";
import { LocalChange, type Resolution, type SyncSession } from "@/db/sync";
import { CloudError, cloud, exchangeAuthCode } from "@/lib/cloud/client";
import { SyncConflict } from "@/lib/cloud/merge";
import { EncryptionError } from "@/lib/crypto/envelope";
import { readUserPreferences, subscribeUserPreferences } from "@/lib/user-preferences";
import {
  AccountAccess,
  ACTIVE_OWNER,
  LOCK,
  leaveAccount,
} from "./account-access";

type Access = { session: SyncSession; email: string };
type Controls = {
  email: string;
  status: string;
  busy: boolean;
  error: string;
  conflict: SyncSession["conflictDetails"];
  sync: (resolution?: Resolution) => void;
  lock: () => void;
  logout: () => void;
};
const CloudContext = createContext<Controls | null>(null);
export const useCloud = () => useContext(CloudContext);

function ActiveAccount({ access, children }: { access: Access; children: ReactNode }) {
  const { session, email } = access;
  const { setTheme } = useTheme();
  const [status, setStatus] = useState("Oczekiwanie na synchronizację");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<Controls["conflict"]>(null);
  const leaving = useRef(false);
  const working = useRef(false);
  const retry = useRef(false);
  const sync = useCallback(
    async (resolution?: Resolution) => {
      if (leaving.current) return;
      if (working.current) {
        retry.current = true;
        return;
      }
      if (!resolution && session.conflictDetails) return;
      if (!navigator.onLine) {
        setStatus("Offline · zmiany zapisane na urządzeniu");
        return;
      }
      working.current = true;
      setBusy(true);
      setError("");
      try {
        const preferences = await session.synchronize(resolution);
        setTheme(preferences.theme);
        setConflict(null);
        setStatus(
          "Zsynchronizowano · " +
            new Date().toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" }),
        );
      } catch (cause) {
        if (cause instanceof LocalChange) retry.current = true;
        else {
          const text =
            cause instanceof CloudError ||
            cause instanceof SyncConflict ||
            cause instanceof EncryptionError
              ? cause.message
              : "Nie udało się zsynchronizować. Zmiany pozostają na urządzeniu.";
          setError(text);
          setStatus("Synchronizacja wstrzymana");
          if (cause instanceof SyncConflict) {
            setConflict(session.conflictDetails);
            toast.error("Wybierz wersję danych w ustawieniach.");
          }
        }
      } finally {
        working.current = false;
        setBusy(false);
      }
    },
    [session, setTheme],
  );

  const leave = useCallback(
    async (logout = false, broadcast = false) => {
      if (leaving.current) return;
      leaving.current = true;
      setBusy(true);
      try {
        await session.lock();
      } catch {
        leaving.current = false;
        setBusy(false);
        const message = "Nie udało się zablokować danych. Zamknij edycję i spróbuj ponownie.";
        toast.error(message);
        setError(message);
        return;
      }
      if (logout) {
        try {
          await cloud({ action: "logout" });
          leaveAccount();
          return;
        } catch {
          try {
            sessionStorage.setItem("margines:logout-failed", "1");
          } catch {
            window.location.reload();
            return;
          }
        }
      }
      if (broadcast) localStorage.setItem(LOCK, Date.now().toString());
      window.location.reload();
    },
    [session],
  );
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let hiddenAt = 0;
    let lockTimer: ReturnType<typeof setTimeout>;
    function later() {
      clearTimeout(timer);
      timer = setTimeout(() => void sync(), 1600);
    }
    function refresh() {
      void sync();
    }
    function visibility() {
      clearTimeout(lockTimer);
      if (document.hidden) {
        hiddenAt = Date.now();
        lockTimer = setTimeout(() => void leave(), 15 * 60000);
        refresh();
      } else if (hiddenAt && Date.now() - hiddenAt > 15 * 60000) {
        void leave();
      } else refresh();
    }
    function restored(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    function storage(event: StorageEvent) {
      if (
        event.key === LOCK ||
        (event.key === ACTIVE_OWNER && event.newValue !== session.owner)
      ) {
        void leave();
      }
    }
    Dexie.on("storagemutated", later);
    const unsubscribe = subscribeUserPreferences(later);
    window.addEventListener("pageshow", restored);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    window.addEventListener("storage", storage);
    document.addEventListener("visibilitychange", visibility);
    const start = setTimeout(refresh, 0);
    const tick = setInterval(() => {
      if (!document.hidden) refresh();
    }, 60000);
    const drain = setInterval(() => {
      if (retry.current && !working.current) {
        retry.current = false;
        refresh();
      }
    }, 2500);
    return () => {
      clearTimeout(lockTimer);
      clearTimeout(timer);
      clearTimeout(start);
      clearInterval(tick);
      clearInterval(drain);
      unsubscribe();
      Dexie.on("storagemutated").unsubscribe(later);
      window.removeEventListener("pageshow", restored);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
      window.removeEventListener("storage", storage);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [sync, session, leave]);

  const lock = () => void leave(false, true);
  const logout = () => void leave(true);
  return (
    <CloudContext.Provider
      value={{ email, busy, status, error, conflict, sync, lock, logout }}
    >
      {children}
    </CloudContext.Provider>
  );
}

const subscribe = () => () => {};
function initialMode() {
  try {
    return localStorage.getItem(ACTIVE_OWNER) ?? "";
  } catch {
    return "";
  }
}

export function CloudProvider({ children }: { children: ReactNode }) {
  const boot = useSyncExternalStore(subscribe, initialMode, () => null);
  const [access, setAccess] = useState<Access | null>(null);
  const [finishingEmailLink, setFinishingEmailLink] = useState(false);
  const emailLinkCode = useRef<string | null>(null);
  const { setTheme } = useTheme();
  const router = useRouter();
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("code");
    if (!code || emailLinkCode.current === code) return;
    emailLinkCode.current = code;
    setFinishingEmailLink(true);
    void exchangeAuthCode(code)
      .then(({ recovery }) =>
        router.replace(recovery ? "/login?reset=1" : "/login?verified=1"),
      )
      .catch(() => {
        toast.error(
          "Link jest nieprawidłowy lub wygasł. Jeśli potwierdzasz e-mail, spróbuj zalogować się hasłem; przy odzyskiwaniu hasła wyślij nowy link.",
        );
        router.replace("/login");
      })
      .finally(() => setFinishingEmailLink(false));
  }, [router]);
  if (boot === null)
    return (
      <main className="grid min-h-dvh place-items-center font-display text-2xl">Margines</main>
    );
  if (finishingEmailLink)
    return (
      <main className="grid min-h-dvh place-items-center font-display text-2xl" role="status">
        Potwierdzam adres e-mail…
      </main>
    );
  if (access) return <ActiveAccount access={access}>{children}</ActiveAccount>;
  const login = location.pathname === "/login" || location.pathname === "/signup";
  if (!boot && !login) return children;
  return (
    <AccountAccess
      remembered={boot || null}
      onOpen={(session, email) => {
        bindAccount(session.store);
        setTheme(readUserPreferences().theme);
        setAccess({ session, email });
        if (login) router.replace("/");
      }}
    />
  );
}
