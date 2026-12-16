// Bad input is the caller's mistake: a 400 that says what to fix,
// never a 500 that looks like our bug.
export class BadRequest extends Error {}
