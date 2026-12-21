/** Language of the command line tools: `--lang=it|en|ja|ko|zh`, otherwise the system one. Import it first. */
import { isLanguage, matchLanguage, setLanguage } from '../src/core/i18n';

const PREFIX = '--lang=';
const wanted = process.argv.find((a) => a.startsWith(PREFIX))?.slice(PREFIX.length);
setLanguage(
  isLanguage(wanted) ? wanted : matchLanguage(Intl.DateTimeFormat().resolvedOptions().locale),
);
