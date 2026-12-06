export function Notice({ text }: { text: string }) {
  return <p className="rounded-card bg-sunken p-4 text-sm">{text}</p>;
}

export type AppStatus = "connected" | "off" | "reconnect" | "info";

const STATUS_TEXT: Record<Exclude<AppStatus, "info">, string> = {
  connected: "Connected",
  off: "Not connected",
  reconnect: "Needs reconnect",
};

// One row in Profile → Connected apps. `children` holds the row's actions; `extra` renders
// full-width under the row (e.g. Spotify's artists).
export function AppRow({
  name,
  detail,
  status,
  children,
  extra,
}: {
  name: string;
  detail: React.ReactNode;
  status: AppStatus;
  children?: React.ReactNode;
  extra?: React.ReactNode;
}) {
  return (
    <li className="flex flex-col gap-3 px-5 py-4">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="font-medium">{name}</p>
          <p className="text-sm text-ink-muted">{detail}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {status === "info" ? null : (
            <span
              className={`text-sm ${
                status === "connected"
                  ? "text-success"
                  : status === "reconnect"
                    ? "text-warning"
                    : "text-ink-muted"
              }`}
            >
              {STATUS_TEXT[status]}
            </span>
          )}
          {children}
        </div>
      </div>
      {extra}
    </li>
  );
}
