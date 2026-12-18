// Ephemeral status only. No text, queue persistence or model imports.
export const memoryStatus = new Map()
export const getMemoryStatus = profile => memoryStatus.get(profile) ?? null
export function setMemoryStatus(profile, update) {
  const stored = memoryStatus.get(profile)
  const prior = stored?.generation === update.generation ? stored : {}
  const next = {...update}
  if (prior?.lastFailure) next.lastFailure = prior.lastFailure
  if (update.state === 'failed') next.lastFailure = {message:update.message,time:update.time}
  memoryStatus.set(profile,next)
  return next
}
export function clearMemoryStatus(profile) {
  memoryStatus.delete(profile)
}
