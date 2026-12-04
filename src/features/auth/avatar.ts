// DiceBear Cats, Dogs and Pixel Art, CC0 1.0: https://www.dicebear.com/styles/
export const avatarGroups = [
  { name: '猫咪', ids: ['miso', 'pepper', 'tofu', 'mochi'] },
  { name: '狗狗', ids: ['scout', 'pippin', 'biscuit', 'maple'] },
  { name: '像素人物', ids: ['ada', 'nova', 'river', 'quinn'] },
] as const

export type AvatarId = (typeof avatarGroups)[number]['ids'][number]

const defaultAvatar: AvatarId = 'miso'
const avatars = avatarGroups.flatMap<AvatarId>(({ ids }) => ids)
const storagePrefix = 'cpa-learning.auth.avatar.'

export function loadAvatar(userId: string | null): AvatarId {
  if (!userId) return defaultAvatar
  try {
    const saved = window.localStorage.getItem(storagePrefix + userId)
    return avatars.find((avatar) => avatar === saved) ?? defaultAvatar
  } catch {
    return defaultAvatar
  }
}

export function saveAvatar(userId: string, avatar: AvatarId): void {
  try {
    window.localStorage.setItem(storagePrefix + userId, avatar)
  } catch {
    // The current session can still show the selected avatar.
  }
}
