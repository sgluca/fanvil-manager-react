// datetime-local inputs are Europe/Rome wall time, whatever the browser's zone.
const romeParts = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Rome",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const romeOffset = (utcMs: number) => {
  const p = Object.fromEntries(
    romeParts.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]),
  );
  const wall = Date.UTC(
    +p.year,
    +p.month - 1,
    +p.day,
    +p.hour,
    +p.minute,
    +p.second,
  );
  return wall - Math.floor(utcMs / 1000) * 1000;
};
export const romeLocalToIso = (v: string, endOfMinute = false) => {
  const [d, t = "00:00"] = v.split("T");
  const [y, m, day] = d.split("-").map(Number),
    [h, mi] = t.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, day, h, mi);
  let utc = wall - romeOffset(wall);
  utc = wall - romeOffset(utc);
  return new Date(utc + (endOfMinute ? 59999 : 0)).toISOString();
};
export const isoToRomeLocal = (iso: string | null | undefined) =>
  iso
    ? new Date(Date.parse(iso) + romeOffset(Date.parse(iso)))
        .toISOString()
        .slice(0, 16)
    : "";
