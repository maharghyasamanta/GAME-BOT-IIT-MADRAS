import React, { useState } from 'react';
import { Archive, Check, Copy, Download, FileText, Terminal } from 'lucide-react';
import {
  BOT_CMD_SOURCE,
  BOT_PY_SOURCE,
  BOT_STRATEGY_SECTIONS,
  IGRIS_PY_SOURCE,
  LEGEND3_PY_SOURCE,
  STARTER_PYTHON_PY_SOURCE,
  UNO_V5_PY_SOURCE,
} from '../game/botSource';
import { createZipBlob } from '../game/zip';

type BotFileKey = 'legend3.py' | 'igris.py' | 'uno_v5.py' | 'bot.py' | 'starter_python.py' | 'bot.cmd';

const ZIP_BUNDLES: Record<
  BotFileKey,
  { zipName: string; pyName: string; pySource: string }
> = {
  'legend3.py': {
    zipName: 'legend3.zip',
    pyName: 'legend3.py',
    pySource: LEGEND3_PY_SOURCE,
  },
  'igris.py': {
    zipName: 'igris.zip',
    pyName: 'igris.py',
    pySource: IGRIS_PY_SOURCE,
  },
  'uno_v5.py': {
    zipName: 'uno_v5.zip',
    pyName: 'uno_v5.py',
    pySource: UNO_V5_PY_SOURCE,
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
    zipName: 'legend3.zip',
    pyName: 'legend3.py',
    pySource: LEGEND3_PY_SOURCE,
  },
};

export const PythonBotView: React.FC = () => {
  const [activeFile, setActiveFile] = useState<BotFileKey>('legend3.py');
  const [copied, setCopied] = useState(false);

  const source =
    activeFile === 'legend3.py'
      ? LEGEND3_PY_SOURCE
      : activeFile === 'igris.py'
        ? IGRIS_PY_SOURCE
        : activeFile === 'uno_v5.py'
          ? UNO_V5_PY_SOURCE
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
        <div className="bg-[#111622] border border-[#1e2738] rounded-xl p-4">
          <h2 className="text-base font-display font-semibold text-slate-100">
            Pure Python 3 Stdlib Bots (Legend 3.0, Igris, UNO v5 & Legend)
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Tournament-ready Python stdlib bots with top-level <code className="text-sky-300">bot.cmd</code> packaging and deterministic sub-250 ms pathfinding.
          </p>
          <div className="mt-3 pt-3 border-t border-[#1e2738] grid grid-cols-3 gap-2 text-center">
            <div className="bg-[#0b0f17] border border-[#1e2738] rounded-lg p-2">
              <div className="text-xs text-slate-400">vs Starter Py</div>
              <div className="text-sm font-mono font-semibold text-emerald-400 tabular-nums">
                20 / 20
              </div>
            </div>
            <div className="bg-[#0b0f17] border border-[#1e2738] rounded-lg p-2">
              <div className="text-xs text-slate-400">vs Starter C++</div>
              <div className="text-sm font-mono font-semibold text-emerald-400 tabular-nums">
                20 / 20
              </div>
            </div>
            <div className="bg-[#0b0f17] border border-[#1e2738] rounded-lg p-2">
              <div className="text-xs text-slate-400">Peak Turn</div>
              <div className="text-sm font-mono font-semibold text-slate-100 tabular-nums">
                &lt; 150 ms
              </div>
            </div>
          </div>
          <a
            href="/legend3_and_igris.pdf"
            download="legend3_and_igris.pdf"
            className="mt-3 w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-md border border-[#263248] bg-[#161e2e] text-slate-100 hover:bg-[#1c263b] transition-colors"
          >
            <FileText className="w-3.5 h-3.5 text-sky-400" />
            <span>Download Legend 3.0 &amp; Igris PDF</span>
          </a>
        </div>

        <div className="bg-[#111622] border border-[#1e2738] rounded-xl divide-y divide-[#1a2232]">
          {BOT_STRATEGY_SECTIONS.map((sec, idx) => (
            <div key={sec.id} className="p-3.5">
              <div className="flex items-baseline gap-2">
                <span className="font-mono text-xs font-semibold text-sky-400 tabular-nums">
                  0{idx + 1}.
                </span>
                <h3 className="text-sm font-semibold text-slate-100">{sec.title}</h3>
              </div>
              <p className="mt-1 text-xs text-slate-300">{sec.summary}</p>
              <ul className="mt-1.5 space-y-1 text-xs text-slate-400 list-disc pl-4">
                {sec.details.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="bg-[#111622] text-slate-100 rounded-xl p-3.5 border border-[#1e2738]">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-300 tracking-wide mb-2">
            <Terminal className="w-3.5 h-3.5 text-sky-400" />
            <span>CLI Match Runner</span>
          </div>
          <pre className="text-xs font-mono text-slate-300 overflow-x-auto leading-relaxed">
            {`python3 play_map.py m06 my_bot starter_bots/python\ncq check my_bot\ncq bench my_bot --vs cpp`}
          </pre>
        </div>
      </div>

      {/* Right Code Viewer */}
      <div className="lg:col-span-8 bg-[#111622] border border-[#1e2738] rounded-xl flex flex-col overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#1e2738] bg-[#151c2a] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {(['legend3.py', 'igris.py', 'uno_v5.py', 'bot.py', 'starter_python.py', 'bot.cmd'] as const).map((file) => (
              <button
                key={file}
                type="button"
                onClick={() => setActiveFile(file)}
                className={`px-3 py-1 text-xs font-mono font-medium rounded-md border whitespace-nowrap shrink-0 transition-colors ${
                  activeFile === file
                    ? 'bg-sky-500 text-slate-950 border-sky-500 font-semibold'
                    : 'bg-[#0b0f17] text-slate-300 border-[#263248] hover:border-slate-500'
                }`}
              >
                {file}
              </button>
            ))}
            <span className="ml-2 text-xs font-mono text-slate-400 tabular-nums">
              {lines.length} lines
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-[#263248] bg-[#161e2e] text-slate-200 hover:bg-[#1c263b] whitespace-nowrap shrink-0"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownload(activeFile, source)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-[#263248] bg-[#161e2e] text-slate-200 hover:bg-[#1c263b] whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download {activeFile}</span>
            </button>
            <a
              href="/legend3_and_igris.pdf"
              download="legend3_and_igris.pdf"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-[#263248] bg-[#161e2e] text-slate-200 hover:bg-[#1c263b] whitespace-nowrap shrink-0"
            >
              <FileText className="w-3.5 h-3.5 text-sky-400" />
              <span>PDF</span>
            </a>
            <button
              type="button"
              onClick={handleDownloadZip}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md bg-sky-500 text-slate-950 hover:bg-sky-400 whitespace-nowrap shrink-0"
            >
              <Archive className="w-3.5 h-3.5" />
              <span>Download {activeBundle.zipName}</span>
            </button>
          </div>
        </div>
        <div className="bg-[#090d14] text-slate-200 overflow-auto max-h-[680px] p-3 font-mono text-xs leading-5">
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
