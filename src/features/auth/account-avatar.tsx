import { avatarSymbols } from './avatar.ts'

export function AccountAvatar({ variant, large = false }: { variant: number; large?: boolean }) {
  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-full bg-violet-100 leading-none text-violet-800 ${large ? 'size-12 text-2xl' : 'size-7 text-sm'}`}>
      {avatarSymbols[variant]}
    </span>
  )
}
