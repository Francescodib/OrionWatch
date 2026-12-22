import { usePolling } from "../utils/polling";
import { fetchDsnStatus } from "../adapters/dsn";

export function useDsn(enabled: boolean = true) {
  return usePolling("dsn", fetchDsnStatus, 30_000, enabled);
}
