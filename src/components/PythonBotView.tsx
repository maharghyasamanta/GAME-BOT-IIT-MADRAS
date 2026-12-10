import React, { useState } from 'react';
import { Archive, Check, Copy, Download, Terminal } from 'lucide-react';
import {
  BOT_CMD_SOURCE,
  BOT_PY_SOURCE,
  BOT_STRATEGY_SECTIONS,
  IGRIS_PY_SOURCE,
  STARTER_PYTHON_PY_SOURCE,
  UNO_V5_PY_SOURCE,
} from '../game/botSource';
import { createZipBlob } from '../game/zip';

type BotFileKey = 'uno_v5.py' | 'igris.py' | 'bot.py' | 'starter_python.py' | 'bot.cmd';

const ZIP_BUNDLES: Record<
  BotFileKey,
  { zipName: string; pyName: string; pySource: string }
> = {
  'uno_v5.py': {
    zipName: 'uno_v5.zip',
    pyName: 'uno_v5.py',
    pySource: UNO_V5_PY_SOURCE,
  },
  'igris.py': {
    zipName: 'igris.zip',
    pyName: 'igris.py',
    pySource: IGRIS_PY_SOURCE,
  },
  'bot.py': {
    zipName: 'legend.zip',
    pyName: 'bot.py',
    pySource: BOT_PY_SOURCE,
  },
  'starter_python.py': {
    zipName: 'starter_python.zip',
    pyName: 'starter_python.py',
    pySource: STARTER_PYTHON_PY_SOURCE,
  },
  'bot.cmd': {
    zipName: 'uno_v5.zip',
    pyName: 'uno_v5.py',
    pySource: UNO_V5_PY_SOURCE,
  },
};

export const PythonBotView: React.FC = () => {
  const [activeFile, setActiveFile] = useState<BotFileKey>('uno_v5.py');
  const [copied, setCopied] = useState(false);

  const source =
    activeFile === 'uno_v5.py'
      ? UNO_V5_PY_SOURCE
      : activeFile === 'igris.py'
        ? IGRIS_PY_SOURCE
        : activeFile === 'bot.py'
          ? BOT_PY_SOURCE
          : activeFile === 'starter_python.py'
            ? STARTER_PYTHON_PY_SOURCE
            : BOT_CMD_SOURCE;
  const lines = source.split('\n');
  const activeBundle = ZIP_BUNDLES[activeFile];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(source);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const triggerDownload = (filename: string, blob: Blob) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownload = (filename: BotFileKey, content: string) => {
    triggerDownload(filename, new Blob([content], { type: 'text/plain;charset=utf-8' }));
  };

  const handleDownloadZip = () => {
    const { zipName, pyName, pySource } = activeBundle;
    const zipBlob = createZipBlob([
      { name: 'bot.cmd', content: `python3 ${pyName}\n`, mode: 0o100755 },
      { name: pyName, content: pySource, mode: 0o100755 },
    ]);
    triggerDownload(zipName, zipBlob);
  };

  return (
    <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 py-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left Strategy Breakdown */}
      <div className="lg:col-span-4 space-y-4">
        <div className="bg-white border border-slate-200 rounded-md p-4">
          <h2 className="text-base font-semibold text-slate-900">
            Pure Python 3 Stdlib Bots (Igris & Legend)
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Igris (70% ARMOR Lv.3 + 30% win-required CARGO / DRILL / WEAPON / SENSOR) and Legend Eliminator in pure Python stdlib with sub-250 ms pathfinding.
          </p>
          <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-3 gap-2 text-center">
            <div className="border border-slate-100 rounded p-2">
              <div className="text-xs text-slate-500">vs Starter Py</div>
              <div className="text-sm font-mono font-semibold text-emerald-700 tabular-nums">
                19 / 20
              </div>
            </div>
            <div className="border border-slate-100 rounded p-2">
              <div className="text-xs text-slate-500">vs Starter C++</div>
              <div className="text-sm font-mono font-semibold text-emerald-700 tabular-nums">
                20 / 20
              </div>
            </div>
            <div className="border border-slate-100 rounded p-2">
              <div className="text-xs text-slate-500">Peak Turn</div>
              <div className="text-sm font-mono font-semibold text-slate-900 tabular-nums">
                152 ms
              </div>
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-md divide-y divide-slate-100">
          {BOT_STRATEGY_SECTIONS.map((sec, idx) => (
            <div key={sec.id} className="p-3.5">
              <div className="flex items-baseline gap-2">
                <span className="font-mono text-xs font-semibold text-sky-700 tabular-nums">
                  0{idx + 1}
                </span>
                <h3 className="text-sm font-semibold text-slate-900">{sec.title}</h3>
              </div>
              <p className="mt-1 text-xs text-slate-600">{sec.summary}</p>
              <ul className="mt-1.5 space-y-1 text-xs text-slate-500 list-disc pl-4">
                {sec.details.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="bg-slate-900 text-slate-100 rounded-md p-3.5 border border-slate-800">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">
            <Terminal className="w-3.5 h-3.5 text-sky-400" />
            <span>CLI Match Runner</span>
          </div>
          <pre className="text-xs font-mono text-slate-300 overflow-x-auto leading-relaxed">
            {`python3 play_map.py m06 my_bot starter_bots/python\ncq check my_bot\ncq bench my_bot --vs cpp`}
          </pre>
        </div>
      </div>

      {/* Right Code Viewer */}
      <div className="lg:col-span-8 bg-white border border-slate-200 rounded-md flex flex-col overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {(['uno_v5.py', 'igris.py', 'bot.py', 'starter_python.py', 'bot.cmd'] as const).map((file) => (
              <button
                key={file}
                type="button"
                onClick={() => setActiveFile(file)}
                className={`px-3 py-1 text-xs font-mono font-medium rounded border whitespace-nowrap shrink-0 ${
                  activeFile === file
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                }`}
              >
                {file}
              </button>
            ))}
            <span className="ml-2 text-xs font-mono text-slate-500 tabular-nums">
              {lines.length} lines
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownload(activeFile, source)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download {activeFile}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadZip}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border border-sky-600 bg-sky-600 text-white hover:bg-sky-700 whitespace-nowrap shrink-0"
            >
              <Archive className="w-3.5 h-3.5" />
              <span>Download {activeBundle.zipName}</span>
            </button>
          </div>
        </div>
        <div className="bg-[#0b1220] text-slate-200 overflow-auto max-h-[680px] p-3 font-mono text-xs leading-5">
          <table className="w-full border-collapse">
            <tbody>
              {lines.map((line, idx) => (
                <tr key={idx} className="hover:bg-slate-800/40">
                  <td className="select-none pr-4 text-right text-slate-600 w-10 align-top tabular-nums">
                    {idx + 1}
                  </td>
                  <td className="whitespace-pre text-slate-200">{line || ' '}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
