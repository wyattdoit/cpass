import type { AvatarId } from './avatar.ts'

export function AccountAvatar({ avatar, large = false }: { avatar: AvatarId; large?: boolean }) {
  return (
    <img
      src={`${import.meta.env.BASE_URL}avatars/${avatar}.png`}
      alt=""
      className={`shrink-0 rounded-full bg-violet-100 object-cover ${large ? 'size-12' : 'size-7'}`}
    />
  )
}
