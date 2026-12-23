// Takes private things out of text that a CLI printed, before it is kept or shown. A screen or an error
// message can hold the e-mail address of the account, a token, or a folder with the person's name.
// Every pattern is bounded, so a long or strange text cannot make this slow.

const EMAIL = /(?<![\w.%+-])(?!git@)[\p{L}\p{N}._%+-]{1,64}@(?:[\p{L}\p{N}-]{1,63}\.){1,8}\p{L}{2,24}/gu

const TOKEN = new RegExp(
  `(?<![\\w-])(?:${[
    'gh[pousr]_\\w{20,}',
    'github_pat_\\w{20,}',
    'glpat-[\\w-]{20,}',
    'sk-[\\w-]{16,}',
    'xox[a-z]-[\\w-]{10,}',
    'A[KS]IA[0-9A-Z]{16}',
    'AIza[\\w-]{30,}',
    'ya29\\.[\\w-]{20,}',
    'eyJ[\\w-]{5,}\\.[\\w-]{5,}\\.[\\w-]{5,}',
    '(?<=Bearer )[\\w.~+/=-]{16,}'
  ].join('|')})`,
  'g'
)

// The name of a home folder may have spaces in it if a separator follows.
const NAME = `(?:[^\\\\/:*?"<>|\\r\\n]{0,80}[^\\\\/:*?"<>|\\s](?=[\\\\/])|[^\\\\/:*?"<>|\\s]{0,80}[^\\\\/:*?"<>|\\s'(),;.])`
const HOME = [
  new RegExp(`(?<![a-z])[a-z]:[\\\\/]{1,2}Users[\\\\/]{1,2}${NAME}`, 'gi'),
  new RegExp(`(?<![\\w.~-])(?:(?:/mnt)?/[a-z])?/Users/${NAME}|(?<![\\w.~-])/home/${NAME}`, 'g')
]

export function scrub(text: string): string {
  const clean = text.replace(EMAIL, '<e-mail>').replace(TOKEN, '<token>')
  return HOME.reduce((s, home) => s.replace(home, '~'), clean)
}
