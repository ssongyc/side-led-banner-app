import type { ReactNode } from 'react';

// Keep Korean syllables and adjacent letters or digits together at line ends.
// Only transform rendered strings. Inputs, selectable text and explicit breaks stay intact.
export function wrapDisplayText(children: ReactNode): ReactNode {
  if (Array.isArray(children)) return children.map(wrapDisplayText);
  if (typeof children !== 'string') return children;
  return children.replace(
    /[\uac00-\ud7a3](?=[\uac00-\ud7a3A-Za-z0-9])|[A-Za-z0-9](?=[\uac00-\ud7a3])/g,
    '$&\u2060',
  );
}
