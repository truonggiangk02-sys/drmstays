import Link from 'next/link';
import { parseArticle, parseInline, slugify, type ArticleBlock } from '@/lib/article';
import { siteUrl } from '@/lib/site';

type Lang = 'vi' | 'en';

function Inline({ text, lang, origin }: { text: string; lang: Lang; origin?: string }) {
  return <>{parseInline(text, lang, origin).map((part, index) => {
    if (part.type === 'text') return part.text;
    return part.internal
      ? <Link key={index} href={part.href}>{part.text}</Link>
      : <a key={index} href={part.href} rel="noopener noreferrer">{part.text}</a>;
  })}</>;
}

/** Heading anchors: the heading's own words, with -2, -3... when two headings read the same. */
function anchorIds(blocks: ArticleBlock[]): Array<string | undefined> {
  const seen = new Map<string, number>();
  return blocks.map(block => {
    if (block.type !== 'h2' && block.type !== 'h3') return undefined;
    const base = slugify(block.text, 60) || 'section';
    const count = (seen.get(base) || 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base}-${count}`;
  });
}

/**
 * The text of a journal article as real page structure: <h2>/<h3> headings, paragraphs, lists, question-and-answer pairs
 * and links. The article's own title is the page's <h1> (rendered by the page), so it is not repeated here.
 */
export function ArticleBody({ body, lang, hideUpdated = false }: { body: string; lang: Lang; hideUpdated?: boolean }) {
  // `hideUpdated`: the page already shows the real publish/update dates, so a typed "Last updated" line would only repeat or contradict them.
  const blocks = parseArticle(body).filter(block => !(hideUpdated && block.type === 'p' && block.updated));
  const ids = anchorIds(blocks);
  const origin = siteUrl() || undefined;
  return <div className="structure-article-body">{blocks.map((block, index) => {
    switch (block.type) {
      case 'h2': return <h2 key={index} id={ids[index]}>{block.text}</h2>;
      case 'h3': return <h3 key={index} id={ids[index]}>{block.text}</h3>;
      case 'ul': return <ul key={index}>{block.items.map((item, i) => <li key={i}><Inline text={item} lang={lang} origin={origin} /></li>)}</ul>;
      case 'qa': return <div key={index} className="structure-article-qa"><h3>{block.question}</h3><p><Inline text={block.answer} lang={lang} origin={origin} /></p></div>;
      default: return <p key={index} className={block.updated ? 'structure-article-updated' : undefined}><Inline text={block.text} lang={lang} origin={origin} /></p>;
    }
  })}</div>;
}
