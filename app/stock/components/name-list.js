/** "24 people: …" as a count that opens into the names, instead of a wall of them. */
export function NameList({ title, names, className = '' }) {
  if (!names.length) return null;
  return (
    <details className={`text-xs text-amber-700 dark:text-amber-400 ${className}`}>
      <summary className="cursor-pointer py-1 font-medium">{title} · {names.length}</summary>
      <ul className="columns-2 gap-4 pb-1 pt-1 text-foreground sm:columns-3 lg:columns-4">
        {names.map((name, index) => <li key={index} className="truncate py-0.5">{name}</li>)}
      </ul>
    </details>
  );
}
