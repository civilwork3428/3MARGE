import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';

// --- 遊戲常數 ---
const BALL_TYPES = ['🔴', '🟡', '🔵', '🟢', '⚪'];
const COLS = 6;
const ROWS = 6;
const BUDGET_PER_COLOR = 6; 

type GameState = 'PLAYING' | 'BOMBING' | 'SPARKLING' | 'SETTLEMENT' | 'LOSE';

interface Pos { r: number; c: number; }

interface Particle {
  id: number; x: number; y: number; vx: number; vy: number;
  color: string; life: number; size: number; rotation: number;
}

const BallGame: React.FC = () => {
  const [grid, setGrid] = useState<(string | null)[][]>(Array(ROWS).fill(null).map(() => Array(COLS).fill(null)));
  const [selected, setSelected] = useState<Pos | null>(null);
  const [gameState, setGameState] = useState<GameState>('PLAYING');
  const [score, setScore] = useState(0);
  const [particles, setParticles] = useState<Particle[]>([]);
  const [isMuted, setIsMuted] = useState(false);
  const [flash, setFlash] = useState(false);
  const [shake, setShake] = useState(false);
  const [showInstructions, setShowInstructions] = useState(false);
  const [nextBeadsQueue, setNextBeadsQueue] = useState<string[]>([]);
  
  const particleIdRef = useRef(0);
  const audioCtxRef = useRef<AudioContext | null>(null);

  // --- 計算自由色珠數 ---
  const getFreeCounts = (currentGrid: (string | null)[][]) => {
    const counts: Record<string, number> = {};
    BALL_TYPES.forEach(t => counts[t] = BUDGET_PER_COLOR);
    currentGrid.forEach(row => row.forEach(cell => {
      if (cell && counts[cell] !== undefined) counts[cell]--;
    }));
    return counts;
  };

  // --- 生成產球預覽隊列 ---
  const refillQueue = (currentGrid: (string | null)[][], currentQueue: string[]) => {
    const freeCounts = getFreeCounts(currentGrid);
    // 扣除已經在隊列中的球
    currentQueue.forEach(color => {
      if (freeCounts[color] > 0) freeCounts[color]--;
    });

    const newQueue = [...currentQueue];
    while (newQueue.length < 6) {
      const validColors = BALL_TYPES.filter(t => freeCounts[t] > 0);
      if (validColors.length === 0) break;
      const color = validColors[Math.floor(Math.random() * validColors.length)];
      newQueue.push(color);
      freeCounts[color]--;
    }
    return newQueue;
  };

  // --- 音效與動畫 ---
  const playPop = (freq = 400) => {
    if (isMuted) return;
    if (!audioCtxRef.current) audioCtxRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
    const ctx = audioCtxRef.current;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(freq * 2, ctx.currentTime + 0.1);
    g.gain.setValueAtTime(0.1, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.1);
    osc.connect(g).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.1);
  };

  const createExplosion = (r: number, c: number, color: string, isBig = false) => {
    const newParticles: Particle[] = [];
    const count = isBig ? 80 : 30;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (isBig ? 5 : 2) + Math.random() * 5;
      newParticles.push({
        id: particleIdRef.current++,
        x: c * 50 + 25, y: r * 50 + 25,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        color: color === '🔴' ? '#ff5e7d' : color === '🟡' ? '#fbbf24' : color === '🔵' ? '#3b82f6' : color === '🟢' ? '#22c55e' : '#f8fafc',
        life: 100, size: 3 + Math.random() * 4, rotation: Math.random() * 360
      });
    }
    setParticles(prev => [...prev, ...newParticles]);
  };

  useEffect(() => {
    const timer = setInterval(() => {
      setParticles(prev => prev.map(p => ({
        ...p, x: p.x + p.vx, y: p.y + p.vy, vy: p.vy + 0.1, life: p.life - 2.5
      })).filter(p => p.life > 0));
    }, 16);
    return () => clearInterval(timer);
  }, []);

  // --- 遊戲邏輯：路徑尋找 ---
  const hasPath = (start: Pos, end: Pos, currentGrid: (string | null)[][]) => {
    const queue: Pos[] = [start];
    const visited = new Set<string>();
    visited.add(`${start.r},${start.c}`);
    while (queue.length > 0) {
      const { r, c } = queue.shift()!;
      if (r === end.r && c === end.c) return true;
      const neighbors = [[r-1, c], [r+1, c], [r, c-1], [r, c+1]];
      for (const [nr, nc] of neighbors) {
        if (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS && !currentGrid[nr][nc] && !visited.has(`${nr},${nc}`)) {
          visited.add(`${nr},${nc}`);
          queue.push({ r: nr, c: nc });
        }
      }
    }
    return false;
  };

  // --- 遊戲邏輯：隨機產球 ---
  const spawnBeads = (currentGrid: (string | null)[][], count = 1, queue: string[]) => {
    const newGrid = currentGrid.map(r => [...r]);
    const availableSlots: Pos[] = [];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if (!newGrid[r][c]) availableSlots.push({ r, c });
      }
    }

    const currentSpawnList = queue.slice(0, count);
    const remainingQueue = queue.slice(count);

    let spawned = 0;
    while (spawned < currentSpawnList.length && availableSlots.length > 0) {
      const idx = Math.floor(Math.random() * availableSlots.length);
      const pos = availableSlots.splice(idx, 1)[0];
      newGrid[pos.r][pos.c] = currentSpawnList[spawned];
      spawned++;
    }
    
    // 生成新的預覽隊列
    const finalQueue = refillQueue(newGrid, remainingQueue);
    return { newGrid, finalQueue };
  };

  const checkLines = (currentGrid: (string | null)[][]) => {
    const toClear = new Set<string>();
    const lines: { color: string, length: number }[] = [];
    const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const color = currentGrid[r][c];
        if (!color) continue;
        for (const [dr, dc] of dirs) {
          const line: Pos[] = [{ r, c }];
          let nr = r + dr, nc = c + dc;
          while (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS && currentGrid[nr][nc] === color) {
            line.push({ r: nr, c: nc });
            nr += dr; nc += dc;
          }
          if (line.length >= 3) {
            line.forEach(p => toClear.add(`${p.r},${p.c}`));
            lines.push({ color, length: line.length });
          }
        }
      }
    }

    if (toClear.size > 0) {
      const nextGrid = currentGrid.map(r => [...r]);
      toClear.forEach(key => {
        const [r, c] = key.split(',').map(Number);
        const color = nextGrid[r][c]!;
        createExplosion(r, c, color, false);
        nextGrid[r][c] = null;
      });
      let turnScore = 0;
      let triggerBomb = false;
      let triggerSparkle = false;
      lines.forEach(l => {
        if (l.length === 3) turnScore += 100;
        else if (l.length === 4) { turnScore += 400; triggerBomb = true; }
        else if (l.length >= 5) { turnScore += 1200; triggerSparkle = true; }
      });
      return { nextGrid, turnScore, triggerBomb, triggerSparkle };
    }
    return null;
  };

  const triggerSettlement = (finalGrid: (string | null)[][]) => {
    setGameState('SETTLEMENT');
    setShake(true);
    setFlash(true);
    finalGrid.forEach((row, r) => {
      row.forEach((cell, c) => {
        if (cell) {
          setTimeout(() => {
            createExplosion(r, c, cell, true);
            playPop(150 + r * 30 + c * 10);
          }, (r * COLS + c) * 40);
        }
      });
    });
    setTimeout(() => {
      setShake(false);
      setFlash(false);
      setGrid(Array(ROWS).fill(null).map(() => Array(COLS).fill(null)));
    }, 2500);
  };

  const handleCellClick = async (r: number, c: number) => {
    if (gameState !== 'PLAYING' && gameState !== 'BOMBING' && gameState !== 'SPARKLING') return;

    if (gameState === 'BOMBING' && grid[r][c]) {
      const nextGrid = grid.map(row => [...row]);
      const color = nextGrid[r][c]!;
      nextGrid[r][c] = null;
      createExplosion(r, c, color, true);
      setGrid(nextGrid);
      setGameState('PLAYING');
      playPop(600);
      return;
    }

    if (gameState === 'SPARKLING' && grid[r][c]) {
      const colorToClear = grid[r][c];
      const nextGrid = grid.map(row => row.map(cell => {
        if (cell === colorToClear) {
          createExplosion(0, 0, cell, true);
          return null;
        }
        return cell;
      }));
      setGrid(nextGrid);
      setGameState('PLAYING');
      setFlash(true);
      setTimeout(() => setFlash(false), 200);
      playPop(800);
      return;
    }

    const cell = grid[r][c];
    if (cell) {
      setSelected({ r, c });
      playPop(300);
    } else if (selected) {
      if (hasPath(selected, { r, c }, grid)) {
        const color = grid[selected.r][selected.c];
        let nextGrid = grid.map(row => [...row]);
        nextGrid[selected.r][selected.c] = null;
        nextGrid[r][c] = color;
        setSelected(null);
        playPop(450);

        let turnScore = 0;
        let isBombTriggered = false;
        let isSparkleTriggered = false;
        
        let spawnCount = 3; 
        const result = checkLines(nextGrid);
        
        if (result) {
          turnScore += result.turnScore;
          nextGrid = result.nextGrid;
          isBombTriggered = result.triggerBomb;
          isSparkleTriggered = result.triggerSparkle;
        } else {
          spawnCount += 3;
        }

        const spawnResult = spawnBeads(nextGrid, spawnCount, nextBeadsQueue);
        let currentGridAfterSpawn = spawnResult.newGrid;
        let currentQueueAfterSpawn = spawnResult.finalQueue;
        
        const chainResult = checkLines(currentGridAfterSpawn);
        
        let finalGridForThisTurn: (string | null)[][];
        if (chainResult) {
          turnScore += chainResult.turnScore;
          finalGridForThisTurn = chainResult.nextGrid;
          if (chainResult.triggerBomb) isBombTriggered = true;
          if (chainResult.triggerSparkle) isSparkleTriggered = true;
          // 消完之後再次補充預覽隊列
          currentQueueAfterSpawn = refillQueue(finalGridForThisTurn, currentQueueAfterSpawn);
        } else {
          finalGridForThisTurn = currentGridAfterSpawn;
        }

        setGrid(finalGridForThisTurn);
        setNextBeadsQueue(currentQueueAfterSpawn);
        setScore(prev => prev + turnScore);

        const freeCounts = getFreeCounts(finalGridForThisTurn);
        const remainingColors = BALL_TYPES.filter(t => freeCounts[t] > 0);

        if (remainingColors.length <= 1) {
          triggerSettlement(finalGridForThisTurn);
        } else {
          if (isSparkleTriggered) setGameState('SPARKLING');
          else if (isBombTriggered) setGameState('BOMBING');

          if (finalGridForThisTurn.flat().filter(x => x).length >= ROWS * COLS) {
            setGameState('LOSE');
          }
        }
      }
    }
  };

  const initGame = () => {
    const initialGrid = Array(ROWS).fill(null).map(() => Array(COLS).fill(null));
    // 初始生成一個完整的隊列
    const initialQueue = refillQueue(initialGrid, []);
    const spawnResult = spawnBeads(initialGrid, 6, initialQueue);
    
    setGrid(spawnResult.newGrid);
    setNextBeadsQueue(spawnResult.finalQueue);
    setScore(0);
    setGameState('PLAYING');
    setSelected(null);
    setParticles([]);
    setShowInstructions(false);
  };

  useEffect(() => {
    initGame();
  }, []);

  const freeCounts = getFreeCounts(grid);
  const totalOccupied = grid.flat().filter(x => x).length;
  const isDanger = totalOccupied > (ROWS * COLS * 0.7);

  return (
    <div className={`min-h-screen bg-neutral-950 text-white flex flex-col items-center justify-start p-4 font-sans overflow-hidden transition-transform duration-75 ${shake ? 'animate-shake' : ''}`}>
      <div className={`fixed inset-0 bg-white pointer-events-none transition-opacity duration-300 z-50 ${flash ? 'opacity-40' : 'opacity-0'}`} />

      {/* 遊戲說明 Modal */}
      {showInstructions && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-6 bg-black/80 backdrop-blur-md animate-in fade-in duration-300">
          <div className="bg-neutral-900 border-2 border-neutral-700 p-8 rounded-3xl max-w-sm w-full shadow-2xl overflow-y-auto max-h-[80vh]">
            <h2 className="text-3xl font-black text-yellow-500 mb-6 border-b border-neutral-800 pb-2">斜直橫消珠 說明</h2>
            
            <section className="space-y-6 text-base text-neutral-300">
              <div>
                <h3 className="text-lg text-white font-bold flex items-center gap-2 mb-1">🕹️ 基礎操作</h3>
                <p>點選珠子並選擇通暢的空位移動。不能穿過其他珠子。</p>
              </div>
              
              <div className="bg-neutral-800/50 p-4 rounded-xl border border-red-900/30">
                <h3 className="text-lg text-red-400 font-bold flex items-center gap-2 mb-1">⚠️ 產球機制 (3/3)</h3>
                <p>每次移動補充 <span className="text-white font-bold">3 球</span>。</p>
                <p className="mt-1">若該步<span className="text-white font-bold">未消珠</span>，額外再加 <span className="text-white font-bold">3 球</span> (總計 6 球)！</p>
                <p className="mt-2 text-xs opacity-70">💡 觀察「下次預覽」來規劃五消連線！</p>
              </div>

              <div>
                <h3 className="text-lg text-cyan-400 font-bold flex items-center gap-2 mb-1">✨ 連線效果</h3>
                <ul className="list-disc list-inside space-y-2">
                  <li><span className="text-white">3 連珠</span>：基礎消除 (+100)</li>
                  <li><span className="text-red-400">4 連珠</span>：獲得 <span className="text-white font-bold">炸彈</span>，點球退回自由區。</li>
                  <li><span className="text-cyan-400">5+ 連珠</span>：獲得 <span className="text-white font-bold">閃光</span>，清空全場同色。</li>
                </ul>
              </div>

              <div className="bg-neutral-800/50 p-4 rounded-xl border border-orange-900/30">
                <h3 className="text-lg text-orange-400 font-bold flex items-center gap-2 mb-1">🔥 舞台結算</h3>
                <p>當下方<span className="text-white font-bold">自由區</span>僅剩單色或全空時，觸發結算大爆炸！</p>
              </div>
            </section>

            <button 
              onClick={() => setShowInstructions(false)}
              className="mt-8 w-full py-4 bg-yellow-500 text-black font-black text-xl rounded-xl hover:bg-yellow-400 active:scale-95 transition-all shadow-lg shadow-yellow-500/20"
            >
              了解！開始遊戲
            </button>
          </div>
        </div>
      )}

      <div className="w-full max-w-md flex justify-between items-center mb-6">
        <div className="bg-neutral-900 px-5 py-3 rounded-xl border border-neutral-800 shadow-inner">
          <div className="text-xs text-neutral-500 font-bold uppercase mb-1">SCORE</div>
          <div className="text-3xl font-black text-yellow-500 tracking-wider leading-none">{score}</div>
        </div>
        <div className="text-center px-2">
            <h1 className="text-3xl font-black italic tracking-tighter text-white drop-shadow-md leading-none mb-1">斜直橫消珠</h1>
            <span className="text-xs bg-red-600 px-2.5 py-0.5 rounded-full font-bold">EX-MODE (3/3)</span>
        </div>
        <div className="flex gap-2">
          <button 
            onClick={() => setShowInstructions(true)} 
            className="w-12 h-12 bg-neutral-900 rounded-xl flex items-center justify-center border border-neutral-800 text-2xl shadow-md active:scale-95 text-cyan-500"
          >
            ❓
          </button>
          <button onClick={() => setIsMuted(!isMuted)} className="w-12 h-12 bg-neutral-900 rounded-xl flex items-center justify-center border border-neutral-800 text-2xl shadow-md active:scale-95">
            {isMuted ? '🔇' : '🔔'}
          </button>
        </div>
      </div>

      <div className="mb-4 h-14 flex items-center text-center max-w-[320px]">
        {gameState === 'BOMBING' && <div className="text-red-400 font-bold animate-pulse text-lg">💣 請炸毀一顆珠子退回自由區</div>}
        {gameState === 'SPARKLING' && <div className="text-cyan-400 font-bold animate-pulse text-lg">✨ 請選擇一色發動全場淨化</div>}
        {gameState === 'SETTLEMENT' && <div className="text-orange-500 font-black animate-bounce text-2xl">🔥 自由區色盡！全場炸裂中 🔥</div>}
        {gameState === 'PLAYING' && (
            <div className={`text-sm font-bold uppercase tracking-widest px-4 leading-tight transition-colors ${isDanger ? 'text-red-500 animate-pulse' : 'text-neutral-500'}`}>
                {isDanger ? '⚠️ 警告：棋盤空間不足！' : ''}
            </div>
        )}
      </div>

      {/* 下次產球預覽區 */}
      <div className="mb-6 flex flex-col items-center">
        <div className="text-[10px] font-black text-neutral-600 uppercase tracking-widest mb-2">下次產球預覽</div>
        <div className="flex gap-2 bg-neutral-900/80 p-3 rounded-2xl border border-neutral-800 shadow-lg">
          {nextBeadsQueue.slice(0, 6).map((color, idx) => (
            <div key={idx} className={`w-10 h-10 bg-neutral-950 rounded-lg border border-neutral-800 flex items-center justify-center text-2xl transition-all duration-300 ${idx >= 3 ? 'opacity-40 scale-75' : 'scale-100 shadow-inner'}`}>
              {color}
            </div>
          ))}
        </div>
      </div>

      <div className="relative p-4 bg-neutral-900 rounded-[32px] border-2 border-neutral-800 shadow-2xl">
        <div className="relative grid grid-cols-6 grid-rows-6 gap-1.5 w-[310px] h-[310px]">
          <div className="absolute inset-0 pointer-events-none z-40 overflow-visible">
            {particles.map(p => (
              <div key={p.id} style={{ left: p.x, top: p.y, width: p.size, height: p.size, backgroundColor: p.color, opacity: p.life / 100, transform: `translate(-50%, -50%) rotate(${p.rotation}deg)` }} className="absolute rounded-full shadow-lg" />
            ))}
          </div>

          {grid.map((row, r) => row.map((cell, c) => (
            <div
              key={`${r}-${c}`}
              onClick={() => handleCellClick(r, c)}
              className={`w-[48px] h-[48px] bg-neutral-950 rounded-xl border transition-all duration-200 flex items-center justify-center text-3xl cursor-pointer relative
                ${selected?.r === r && selected?.c === c ? 'border-yellow-500 scale-105 shadow-[0_0_12px_rgba(250,204,21,0.5)] z-10' : 'border-neutral-900 hover:border-neutral-700'}
                ${gameState === 'BOMBING' && cell ? 'animate-pulse-red' : ''}
                ${gameState === 'SPARKLING' && cell ? 'animate-pulse' : ''}
                ${gameState === 'SETTLEMENT' && cell ? 'scale-150 opacity-0 duration-700' : ''}
              `}
            >
              {cell}
              {!cell && <div className="w-1.5 h-1.5 bg-neutral-900 rounded-full" />}
            </div>
          )))}
        </div>
      </div>

      <div className="mt-8 w-full max-w-sm flex flex-col items-center bg-neutral-900/50 p-6 rounded-3xl border border-neutral-800">
        <div className="text-xs font-black text-neutral-600 uppercase tracking-widest mb-4">自由色珠剩餘（剩單色即結算）</div>
        <div className="flex justify-around w-full">
          {BALL_TYPES.map(t => (
            <div key={t} className="flex flex-col items-center">
              <span className="text-2xl mb-2">{t}</span>
              <div className="flex flex-col gap-1">
                {Array.from({ length: BUDGET_PER_COLOR }).map((_, i) => (
                  <div key={i} className={`w-4 h-1.5 rounded-full ${i < (freeCounts[t] ?? 0) ? 'bg-neutral-400' : 'bg-neutral-800 opacity-20'}`} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-auto mb-8 flex flex-col items-center gap-6">
        {(gameState === 'LOSE' || gameState === 'SETTLEMENT') && (
          <div className="text-center animate-in fade-in slide-in-from-bottom duration-500 px-4">
            <h2 className={`text-4xl font-black italic mb-3 ${gameState === 'SETTLEMENT' ? 'text-orange-500' : 'text-red-600'}`}>
              {gameState === 'SETTLEMENT' ? '舞台全炸：達成結算！' : '任務失敗：全線崩潰'}
            </h2>
            <div className="text-yellow-500 font-black text-3xl mb-6">最終得分：{score}</div>
            <button onClick={initGame} className="px-12 py-4 bg-white text-black font-black text-xl rounded-full shadow-2xl hover:bg-yellow-500 transition-colors active:scale-95">再戰一場 🔄</button>
          </div>
        )}
        {gameState === 'PLAYING' && (
           <button onClick={initGame} className="text-neutral-600 font-bold hover:text-neutral-400 text-sm tracking-widest uppercase transition-colors px-4 py-2 bg-neutral-900/30 rounded-full">重新洗牌</button>
        )}
      </div>

      <style>{`
        @keyframes shake {
          0%, 100% { transform: translate(0, 0); }
          25% { transform: translate(-1.5px, -1.5px); }
          75% { transform: translate(1.5px, 1.5px); }
        }
        .animate-shake { animation: shake 0.1s infinite; }
        
        @keyframes pulse-red { 0%, 100% { border-color: #ef4444; } 50% { border-color: #ffffff; } }
        .animate-pulse-red { animation: pulse-red 0.5s infinite; }
        
        @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }
        .animate-pulse { animation: pulse 0.8s infinite; }
        
        @keyframes bounce { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-8px); } }
        .animate-bounce { animation: bounce 0.4s infinite; }
      `}</style>
    </div>
  );
};

const container = document.getElementById('root');
if (container) {
  const root = createRoot(container);
  root.render(<BallGame />);
}