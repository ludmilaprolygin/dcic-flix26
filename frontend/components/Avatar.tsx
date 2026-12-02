// Avatar generado a partir del id: color estable + iniciales del nombre.

const GRADIENTS = [
  ["#4f7cff", "#8a5cff"],
  ["#00b4d8", "#0077b6"],
  ["#ff7a59", "#ff3d77"],
  ["#2ec4b6", "#1b9aaa"],
  ["#f6c445", "#f08a24"],
  ["#c86bfa", "#6a4cff"],
  ["#5bd17a", "#1f9d55"],
  ["#ff5c8a", "#b5179e"],
];

function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h;
}

function initials(id: string, name: string | null): string {
  if (name) {
    const parts = name.trim().split(/\s+/);
    return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
  }
  return id.replace(/^usr_0*/, "").slice(-3) || "?";
}

export function Avatar({
  id,
  name,
  size = 40,
}: {
  id: string;
  name: string | null;
  size?: number;
}) {
  const [from, to] = GRADIENTS[hash(id) % GRADIENTS.length];
  return (
    <span
      className="avatar"
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.38,
        background: `linear-gradient(135deg, ${from}, ${to})`,
      }}
    >
      {initials(id, name)}
    </span>
  );
}
