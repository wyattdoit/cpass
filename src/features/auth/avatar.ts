export const avatarSymbols = ['●', '✦', '◆', '▲', '■', '✿']

export function randomAvatar(excluding?: number): number {
  const count = avatarSymbols.length - (excluding === undefined ? 0 : 1)
  const index = Math.floor(Math.random() * count)
  return excluding !== undefined && index >= excluding ? index + 1 : index
}
