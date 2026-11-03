type Name =
  | 'arrow'
  | 'left'
  | 'right'
  | 'git'
  | 'search'
  | 'copy'
  | 'download'
  | 'note'
  | 'external'
  | 'close'
  | 'check';

export function Icon({ name }: { name: Name }) {
  return (
    <svg className="icon" aria-hidden="true">
      <use href={`#i-${name}`} />
    </svg>
  );
}
