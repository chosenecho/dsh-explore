export const clock = (date = new Date()) => date.toISOString().slice(0,16)+'Z'
export function clockLine(value) { return value ? 'Current time (UTC): '+value : '' }
