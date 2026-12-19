/** Messages with formatting inside: `Offset set to <b>{ms} ms</b>` becomes real elements. */
import { h, type ComponentChildren } from 'preact';
import { message, type MessageKey, type Params } from '../core/i18n';

type Tag = (children: ComponentChildren) => ComponentChildren;

/**
 * The message as JSX children. Plain tags (`<b>`, `<small>`, `<kbd>`…) become those elements;
 * a tag that needs attributes has a name of its own and is drawn by `tags`.
 */
export function rich(key: MessageKey, params: Params = {}, tags: Record<string, Tag> = {}) {
  const root: ComponentChildren[] = [];
  const open: { name: string; children: ComponentChildren[] }[] = [{ name: '', children: root }];
  const add = (c: ComponentChildren) => open[open.length - 1]!.children.push(c);
  for (const part of message(key).split(/(<\/?\w+>|\{\w+\})/)) {
    if (!part) continue;
    const token = /^(<\/?|\{)(\w+)[>}]$/.exec(part);
    if (!token) add(part);
    else if (token[1] === '{')
      add(Object.hasOwn(params, token[2]!) ? (params[token[2]!] as ComponentChildren) : part);
    else if (part === '<br>') add(h('br', null));
    else if (token[1] === '<') open.push({ name: token[2]!, children: [] });
    else if (open.length > 1) {
      const { name, children } = open.pop()!;
      add(tags[name] ? tags[name](children) : h(name, null, ...children));
    }
  }
  return root;
}
