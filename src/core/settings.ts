/**
 * While Orca cannot read its settings file, it answers with the defaults and no error. So what starts
 * something, uses quota or deletes files waits for two equal answers, some seconds apart.
 */
export async function twice<T>(read: () => Promise<T>, pause: () => Promise<unknown>): Promise<T> {
  const first = await read()
  await pause()
  const second = await read()
  if (JSON.stringify(second) !== JSON.stringify(first)) throw new Error('two answers about the settings are not the same')
  return second
}
