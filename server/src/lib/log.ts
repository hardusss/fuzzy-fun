// One-line logs with a timestamp. `loud` is for things a human must look at (money).

function line(level: string, msg: string, extra?: unknown): string {
  const tail = extra === undefined ? '' : ' ' + fmt(extra);
  return `${new Date().toISOString()} ${level} ${msg}${tail}`;
}

function fmt(x: unknown): string {
  if (x instanceof Error) return x.stack ?? x.message;
  if (typeof x === 'string') return x;
  try {
    return JSON.stringify(x);
  } catch {
    return String(x);
  }
}

export const log = {
  info: (msg: string, extra?: unknown) => console.log(line('INFO ', msg, extra)),
  warn: (msg: string, extra?: unknown) => console.warn(line('WARN ', msg, extra)),
  error: (msg: string, extra?: unknown) => console.error(line('ERROR', msg, extra)),
  loud: (msg: string, extra?: unknown) =>
    console.error(line('ERROR', `!!!!!!!! ${msg} !!!!!!!!`, extra)),
};
