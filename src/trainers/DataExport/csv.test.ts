import { describe, expect, it } from 'vitest';
import type {
  MemoLog,
  PairLog,
  RecognitionLog,
  RecognitionSession,
  TraceLog,
} from '../../storage';
import {
  CSV_EOL,
  escapeCsvField,
  memosCsv,
  pairsCsv,
  recognitionCsv,
  sessionsCsv,
  toCsv,
  toCsvRow,
  tracesCsv,
} from './csv';

describe('escapeCsvField', () => {
  it('leaves a plain field alone', () => {
    expect(escapeCsvField('KR')).toBe('KR');
    expect(escapeCsvField('kangaroo on a bus')).toBe('kangaroo on a bus');
  });

  it('renders empty for null and undefined', () => {
    expect(escapeCsvField(null)).toBe('');
    expect(escapeCsvField(undefined)).toBe('');
    expect(escapeCsvField('')).toBe('');
  });

  it('quotes fields containing a comma', () => {
    expect(escapeCsvField('DG recalled as DB, DB as DG')).toBe(
      '"DG recalled as DB, DB as DG"',
    );
  });

  it('doubles and quotes embedded double quotes', () => {
    expect(escapeCsvField('says "hi"')).toBe('"says ""hi"""');
    expect(escapeCsvField('"')).toBe('""""');
  });

  it('quotes fields containing newlines, LF or CRLF', () => {
    expect(escapeCsvField('line1\nline2')).toBe('"line1\nline2"');
    expect(escapeCsvField('line1\r\nline2')).toBe('"line1\r\nline2"');
    expect(escapeCsvField('line1\rline2')).toBe('"line1\rline2"');
  });

  it('quotes fields with leading or trailing whitespace', () => {
    expect(escapeCsvField(' KR')).toBe('" KR"');
    expect(escapeCsvField('KR ')).toBe('"KR "');
    expect(escapeCsvField('  ')).toBe('"  "');
  });

  it('does not quote apostrophes — a scramble is not special', () => {
    expect(escapeCsvField("R U R' U' F2")).toBe("R U R' U' F2");
  });

  it('writes numbers and booleans plainly, and drops non-finite numbers', () => {
    expect(escapeCsvField(640)).toBe('640');
    expect(escapeCsvField(0)).toBe('0');
    expect(escapeCsvField(-1.5)).toBe('-1.5');
    expect(escapeCsvField(true)).toBe('true');
    expect(escapeCsvField(false)).toBe('false');
    expect(escapeCsvField(Number.NaN)).toBe('');
    expect(escapeCsvField(Number.POSITIVE_INFINITY)).toBe('');
  });
});

describe('toCsvRow / toCsv', () => {
  it('joins fields with commas', () => {
    expect(toCsvRow(['a', 1, true, null])).toBe('a,1,true,');
  });

  it('puts the header first and separates rows with CRLF', () => {
    const csv = toCsv(['letter', 'note'], [['A', 'says "hi", loudly'], ['B', null]]);
    expect(csv).toBe(
      ['letter,note', 'A,"says ""hi"", loudly"', 'B,'].join(CSV_EOL),
    );
    expect(csv.split(CSV_EOL)).toHaveLength(3);
  });

  it('still emits the header for an empty data set', () => {
    expect(toCsv(['a', 'b'], [])).toBe('a,b');
  });

  it('round-trips through a naive RFC-4180 parser', () => {
    const rows = [
      ['plain', 'with,comma', 'with "quotes"'],
      ['multi\nline', ' padded ', ''],
    ];
    const csv = toCsv(['x', 'y', 'z'], rows);
    expect(parseCsv(csv)).toEqual([['x', 'y', 'z'], ...rows]);
  });
});

describe('per-store documents', () => {
  const recognition: RecognitionLog[] = [
    {
      id: '1',
      timestamp: '2026-08-07T10:00:00.000Z',
      mode: 'sticker-recognition',
      pieceType: 'edge',
      letter: 'N',
      latencyMs: 1240,
      correct: false,
      answerLetter: 'M',
    },
  ];

  const session: RecognitionSession = {
    id: 's1',
    timestamp: '2026-08-07T09:59:00.000Z',
    mode: 'no-derivation',
    scope: 'mixed',
    letters: 'ABCDEFGHIJKL',
    preset: 'a-l',
    weakOnly: false,
    weighted: true,
    count: 50,
    cube: 'scrambled',
    answer: 'target',
    instantMs: 1000,
    deadlineMs: 2000,
    revealMs: 750,
  };

  it('writes recognition logs in the documented column order', () => {
    expect(recognitionCsv(recognition)).toBe(
      [
        'letter,pieceType,mode,latencyMs,correct,answerLetter,outcome,input,timestamp,' +
          'sessionId,scope,letters,preset,cube,answerMode,weakOnly,weighted,sessionCount,' +
          'deadlineMs,snapMs,instantMs',
        'N,edge,sticker-recognition,1240,false,M,,,2026-08-07T10:00:00.000Z,,,,,,,,,,,,',
      ].join(CSV_EOL),
    );
  });

  it('joins the session setup onto every rep that has one', () => {
    const logs: RecognitionLog[] = [
      {
        id: '1',
        timestamp: '2026-08-07T10:00:00.000Z',
        mode: 'no-derivation',
        pieceType: 'corner',
        letter: 'C',
        latencyMs: 820,
        correct: true,
        outcome: 'direct',
        sessionId: 's1',
      },
    ];
    expect(recognitionCsv(logs, [session]).split(CSV_EOL)[1]).toBe(
      'C,corner,no-derivation,820,true,,direct,,2026-08-07T10:00:00.000Z,' +
        's1,mixed,ABCDEFGHIJKL,a-l,scrambled,target,false,true,50,2000,,1000',
    );
  });

  it('leaves the session columns empty when the rep names a session that is gone', () => {
    const logs: RecognitionLog[] = [
      { ...recognition[0], sessionId: 'vanished' },
    ];
    const row = recognitionCsv(logs, [session]).split(CSV_EOL)[1];
    expect(row.endsWith('vanished,,,,,,,,,,,')).toBe(true);
  });

  it('writes one row per session, with the drill-specific numbers', () => {
    expect(sessionsCsv([session]).split(CSV_EOL)[1]).toBe(
      's1,2026-08-07T09:59:00.000Z,no-derivation,mixed,ABCDEFGHIJKL,a-l,false,true,50,' +
        'scrambled,target,2000,,1000,750,,',
    );
  });

  it('writes an endless session count as an empty field, not a zero', () => {
    const endless: RecognitionSession = { ...session, count: null };
    expect(sessionsCsv([endless]).split(CSV_EOL)[1]).toContain(',true,,scrambled,');
  });

  it('joins the pair dictionary onto pair logs', () => {
    const logs: PairLog[] = [
      {
        id: '1',
        timestamp: '2026-08-07T10:00:00.000Z',
        pair: 'KR',
        direction: 'pair-to-word',
        latencyMs: 900,
        correct: null,
        hadAssociation: true,
      },
    ];
    const csv = pairsCsv(logs, {
      KR: {
        pair: 'KR',
        word: 'kangaroo, boxing',
        createdAt: '2026-08-01T00:00:00.000Z',
        updatedAt: '2026-08-01T00:00:00.000Z',
      },
    });
    expect(csv.split(CSV_EOL)[1]).toBe(
      'KR,pair-to-word,900,,true,"kangaroo, boxing",2026-08-07T10:00:00.000Z',
    );
  });

  it('leaves the word empty for a pair with no association', () => {
    const logs: PairLog[] = [
      {
        id: '1',
        timestamp: '2026-08-07T10:00:00.000Z',
        pair: 'DG',
        direction: 'rapid',
        latencyMs: 1500,
        correct: true,
        hadAssociation: false,
      },
    ];
    expect(pairsCsv(logs, {}).split(CSV_EOL)[1]).toBe(
      'DG,rapid,1500,true,false,,2026-08-07T10:00:00.000Z',
    );
  });

  it('writes traces with the scramble intact', () => {
    const logs: TraceLog[] = [
      {
        id: '1',
        timestamp: '2026-08-07T10:00:00.000Z',
        scramble: "R U R' U' F2 D",
        pieceType: 'full',
        targets: 'KRBT | DGJW',
        cornerTargets: 'KRBT',
        edgeTargets: 'DGJW',
        answer: 'KRBT DGJW',
        correct: true,
        accuracy: 1,
        totalTimeMs: 12_000,
        targetCount: 8,
        cycleBreaks: 1,
      },
    ];
    expect(tracesCsv(logs).split(CSV_EOL)[1]).toBe(
      "2026-08-07T10:00:00.000Z,R U R' U' F2 D,full,KRBT | DGJW,KRBT DGJW,true,1,12000,8,1",
    );
  });

  it('writes memo times in seconds and joins errors with a semicolon', () => {
    const logs: MemoLog[] = [
      {
        id: '1',
        timestamp: '2026-08-07T10:00:00.000Z',
        mode: 'sub30',
        scope: 'full',
        scramble: "R U R'",
        cornerTargets: 'KRBT',
        edgeTargets: 'DGJW',
        cornerTargetCount: 4,
        edgeTargetCount: 4,
        cornerMemoTimeMs: 11_500,
        edgeMemoTimeMs: null,
        totalMemoTimeMs: 28_340,
        retentionDelaySec: 20,
        recallAnswer: 'KRBT DGJW',
        recallAccuracy: 0.75,
        perfectRecall: false,
        errors: ['edge pair DG recalled as DB', 'corner target T missing, again'],
      },
    ];
    const row = memosCsv(logs).split(CSV_EOL)[1];
    expect(row).toContain(',11.5,,28.34,');
    expect(row).toContain(
      '"edge pair DG recalled as DB; corner target T missing, again"',
    );
    expect(parseCsv(memosCsv(logs))[1]).toHaveLength(14);
  });

  it('emits header-only documents for empty stores', () => {
    expect(recognitionCsv([]).split(CSV_EOL)).toHaveLength(1);
    expect(sessionsCsv([]).split(CSV_EOL)).toHaveLength(1);
    expect(pairsCsv([], {}).split(CSV_EOL)).toHaveLength(1);
    expect(tracesCsv([]).split(CSV_EOL)).toHaveLength(1);
    expect(memosCsv([]).split(CSV_EOL)).toHaveLength(1);
  });
});

/**
 * A minimal RFC 4180 reader, used only to prove the writer round-trips.
 * Deliberately independent of the implementation under test.
 */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      quoted = true;
      i += 1;
      continue;
    }
    if (ch === ',') {
      row.push(field);
      field = '';
      i += 1;
      continue;
    }
    if (ch === '\r' && text[i + 1] === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 2;
      continue;
    }
    field += ch;
    i += 1;
  }
  row.push(field);
  rows.push(row);
  return rows;
}
