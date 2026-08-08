import type { TrainerModule } from '../registry';
import DataExport from './DataExport';

export type { CsvValue } from './csv';
export {
  escapeCsvField,
  memosCsv,
  pairsCsv,
  recognitionCsv,
  sessionsCsv,
  toCsv,
  tracesCsv,
} from './csv';
export type { ExportBundle } from './bundle';
export { buildBundle, bundleJson, exportFilename } from './bundle';
export type { ImportResult, ValidatedBundle, ValidationResult } from './importBundle';
export { mergeBundle, parseBundle, validateBundle } from './importBundle';

const trainer: TrainerModule = {
  id: 'data-export',
  title: 'Export & import',
  description: 'Download everything as JSON or CSV, or merge a backup back in.',
  component: DataExport,
  group: 'analytics',
  order: 43,
};

export default trainer;
