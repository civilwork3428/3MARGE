import { useState, useEffect, useRef, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { motion, AnimatePresence } from 'motion/react';
import { toPng } from 'html-to-image';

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
  const [showInstructions, setShowInstructions] = useState(false);
  const [showCertificate, setShowCertificate] = useState(false);
  const [nickname, setNickname] = useState('');
  const [nextBeadsQueue, setNextBeadsQueue] = useState<string[]>([]);
  const [cellSize, setCellSize] = useState(48);
  
  const particleIdRef = useRef(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gridContainerRef = useRef<HTMLDivElement>(null);
  const certRef = useRef<HTMLDivElement>(null);

  const exportCertificate = async () => {
    if (certRef.current) {
      try {
        const dataUrl = await toPng(certRef.current, { 
          cacheBust: true,
          style: {
            transform: 'scale(1)',
            transformOrigin: 'top left'
          }
        });
        const link = document.createElement('a');
        link.download = `榮譽獎狀-${nickname || '無名英雄'}.png`;
        link.href = dataUrl;
        link.click();
      } catch (err) {
        console.error('Export failed', err);
      }
    }
  };

  // --- 監聽視窗大小調整棋盤 ---
  useEffect(() => {
    const handleResize = () => {
      const width = window.innerWidth;
      const height = window.innerHeight;
      // 根據螢幕寬度計算合適的格子大小，保留邊距
      const availableWidth = Math.min(width - 64, 400); // 400 為最大寬度預留
      const calculatedSize = Math.floor(availableWidth / COLS) - 4; // 減去間距
      setCellSize(Math.max(calculatedSize, 40)); // 最小 40px
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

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
      const sizeFactor = cellSize + 6; // cell size + gap
      newParticles.push({
        id: particleIdRef.current++,
        x: c * sizeFactor + cellSize / 2, 
        y: r * sizeFactor + cellSize / 2,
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
      setFlash(false);
      setGrid(Array(ROWS).fill(null).map(() => Array(COLS).fill(null)));
      setShowCertificate(true);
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
            setTimeout(() => setShowCertificate(true), 1000);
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
    setShowCertificate(false);
  };

  useEffect(() => {
    initGame();
  }, []);

  const freeCounts = getFreeCounts(grid);
  const totalOccupied = grid.flat().filter(x => x).length;
  const isDanger = totalOccupied > (ROWS * COLS * 0.7);

  return (
    <div className={`h-[100dvh] bg-neutral-950 text-white flex flex-col items-center justify-start p-4 font-sans overflow-hidden transition-transform duration-75`}>
      <div className={`fixed inset-0 bg-white pointer-events-none transition-opacity duration-300 z-50 ${flash ? 'opacity-30' : 'opacity-0'}`} />

      {/* 遊戲說明 Modal */}
      <AnimatePresence>
        {showInstructions && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-6 bg-black/90 backdrop-blur-xl"
          >
            <motion.div 
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              className="bg-neutral-900 border border-neutral-800 p-6 rounded-[2rem] max-w-sm w-full shadow-2xl overflow-y-auto max-h-[85vh] custom-scrollbar"
            >
              <h2 className="text-3xl font-black text-yellow-500 mb-6 border-b border-neutral-800 pb-2">斜直橫消珠 說明</h2>
              
              <section className="space-y-6 text-base text-neutral-300">
                <div>
                  <h3 className="text-lg text-white font-bold flex items-center gap-2 mb-1">🕹️ 基礎操作</h3>
                  <p>點選珠子並選擇通暢的空位移動。不能穿過其他珠子。</p>
                </div>
                
                <div className="bg-neutral-800/50 p-4 rounded-2xl border border-red-900/30">
                  <h3 className="text-lg text-red-400 font-bold flex items-center gap-2 mb-1">⚠️ 產球機制</h3>
                  <p>每次移動補充 <span className="text-white font-bold">3 球</span>。</p>
                  <p className="mt-1">若該步<span className="text-white font-bold">未消珠</span>，額外再加 <span className="text-white font-bold">3 球</span>！</p>
                  <p className="mt-2 text-xs opacity-70">💡 觀察「下次預覽」來規劃五消連線！</p>
                </div>

                <div>
                  <h3 className="text-lg text-cyan-400 font-bold flex items-center gap-2 mb-1">✨ 連線效果</h3>
                  <ul className="list-disc list-inside space-y-2">
                    <li><span className="text-white">3 連珠</span>：基礎消除 (+100)</li>
                    <li><span className="text-red-400">4 連珠</span>：獲得 <span className="text-white font-bold">炸彈</span></li>
                    <li><span className="text-cyan-400">5+ 連珠</span>：獲得 <span className="text-white font-bold">閃光淨化</span></li>
                  </ul>
                </div>

                <div className="bg-neutral-800/50 p-4 rounded-2xl border border-orange-900/30">
                  <h3 className="text-lg text-orange-400 font-bold flex items-center gap-2 mb-1">🔥 舞台結算</h3>
                  <p>當<span className="text-white font-bold">自由區</span>僅剩單色或全空時，觸發結算大爆炸！</p>
                </div>
              </section>

              <button 
                onClick={() => setShowInstructions(false)}
                className="mt-8 w-full py-4 bg-yellow-500 text-black font-black text-xl rounded-2xl hover:bg-yellow-400 active:scale-95 transition-all shadow-lg shadow-yellow-500/20"
              >
                開始挑戰
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 結算獎狀 Modal */}
      <AnimatePresence>
        {showCertificate && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[110] flex items-center justify-center p-6 bg-black/95 backdrop-blur-2xl"
          >
            <motion.div 
              ref={certRef}
              initial={{ scale: 0.8, rotate: -2, y: 40 }}
              animate={{ scale: 1, rotate: 0, y: 0 }}
              className="relative bg-[#fdfcf0] border-[12px] border-[#c5a059] p-8 rounded-sm max-w-sm w-full shadow-[0_35px_60px_-15px_rgba(0,0,0,0.6)] text-neutral-900 flex flex-col items-center"
            >
              {/* 獎狀裝飾線條 */}
              <div className="absolute inset-2 border-2 border-[#d4af37] pointer-events-none opacity-40" />
              <div className="absolute top-4 left-4 text-4xl opacity-20 select-none">🏆</div>
              <div className="absolute top-4 right-4 text-4xl opacity-20 select-none">🏆</div>
              
              <h2 className="text-4xl font-serif font-black text-[#8b4513] mb-2 tracking-widest text-center">榮譽獎狀</h2>
              <div className="h-0.5 w-32 bg-[#c0c0c0] mb-8" />
              
              <div className="w-full space-y-6 text-center">
                <div className="space-y-1">
                  <p className="text-xs text-neutral-500 font-bold uppercase tracking-widest">獲得者</p>
                  <input 
                    type="text" 
                    placeholder="輸入暱稱（大俠請留名）" 
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    className="w-full bg-transparent border-b-2 border-neutral-300 py-2 text-center text-2xl font-serif font-bold focus:outline-none focus:border-[#8b4513] transition-colors placeholder:text-neutral-300 placeholder:font-normal placeholder:text-lg"
                  />
                  <p className="text-[10px] text-neutral-400 mt-1 italic">暱稱可填可不填</p>
                </div>

                <div className="py-4 bg-[#f8f5e6] rounded-lg border border-[#e5e1cc]">
                  <p className="text-xs text-[#8b4513]/60 font-bold uppercase mb-1">最終成就得分</p>
                  <p className="text-5xl font-black text-[#8b4513] lining-nums tabular-nums font-serif">
                    {score.toLocaleString()}
                  </p>
                </div>

                <p className="text-sm leading-relaxed font-medium text-neutral-700 font-serif px-4">
                  恭喜玩家 <span className="font-bold text-neutral-900 underline underline-offset-4">{nickname || '無名英雄'}</span>，在「斜直橫消珠：EX 模式」中展現出驚人的反應力與策略眼光，特頒此狀，以資鼓勵。
                </p>

                <div className="pt-8 w-full flex flex-col gap-3">
                  <div className="flex gap-2">
                    <button 
                      onClick={exportCertificate}
                      className="flex-1 py-3 bg-[#c5a059] text-white font-bold rounded-lg hover:bg-[#b08d4a] active:scale-95 transition-all shadow-md"
                    >
                      💾 下載獎狀
                    </button>
                    <button 
                      onClick={initGame}
                      className="flex-1 py-3 bg-[#8b4513] text-white font-bold rounded-lg hover:bg-[#723a10] active:scale-95 transition-all shadow-md"
                    >
                      🔄 重來一場
                    </button>
                  </div>
                  <p className="text-[10px] text-neutral-400 font-serif">發狀日期：{new Date().toLocaleDateString()}</p>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="w-full max-w-md flex justify-between items-center mb-2 sm:mb-4">
        <div className="bg-neutral-900 px-3 py-1.5 rounded-xl border border-neutral-800 shadow-inner">
          <div className="text-[9px] text-neutral-500 font-bold uppercase mb-0.5">SCORE</div>
          <div className="text-xl font-black text-yellow-500 tracking-wider leading-none">{score}</div>
        </div>
        <div className="text-center">
            <h1 className="text-xl sm:text-2xl font-black italic tracking-tighter text-white leading-none mb-1">斜直橫消珠</h1>
            <span className="text-[9px] bg-red-600 px-2 py-0.5 rounded-full font-bold">EX-MODE</span>
        </div>
        <div className="flex gap-1.5">
          <button 
            onClick={() => setShowInstructions(true)} 
            className="w-9 h-9 sm:w-10 sm:h-10 bg-neutral-900 rounded-xl flex items-center justify-center border border-neutral-800 text-lg shadow-md active:scale-95 text-cyan-500"
          >
            ❓
          </button>
          <button onClick={() => setIsMuted(!isMuted)} className="w-9 h-9 sm:w-10 sm:h-10 bg-neutral-900 rounded-xl flex items-center justify-center border border-neutral-800 text-lg shadow-md active:scale-95">
            {isMuted ? '🔇' : '🔔'}
          </button>
        </div>
      </div>

      <div className="mb-1 sm:mb-2 h-6 flex items-center text-center">
        {gameState === 'BOMBING' && <div className="text-red-400 font-bold animate-pulse text-sm">💣 炸毀一顆珠子退回自由區</div>}
        {gameState === 'SPARKLING' && <div className="text-cyan-400 font-bold animate-pulse text-sm">✨ 選擇一色發動全場淨化</div>}
        {gameState === 'SETTLEMENT' && <div className="text-orange-500 font-black animate-bounce text-lg">🔥 自由區色盡！全場炸裂 🔥</div>}
        {gameState === 'PLAYING' && (
            <div className={`text-[10px] font-bold uppercase tracking-widest px-4 leading-tight transition-colors ${isDanger ? 'text-red-500 animate-pulse' : 'text-neutral-500'}`}>
                {isDanger ? '⚠️ 棋盤空間不足！' : ''}
            </div>
        )}
      </div>

      {/* 下次產球預覽區 */}
      <div className="mb-2 sm:mb-4 flex flex-col items-center">
        <div className="text-[9px] font-black text-neutral-600 uppercase tracking-widest mb-1">NEXT QUEUE</div>
        <div className="flex gap-1 sm:gap-2 bg-neutral-900/80 p-1.5 sm:p-2 rounded-xl border border-neutral-800 shadow-lg">
          {nextBeadsQueue.slice(0, 6).map((color, idx) => (
            <div key={idx} className={`w-7 h-7 sm:w-9 sm:h-9 bg-neutral-950 rounded-lg border border-neutral-800 flex items-center justify-center text-lg sm:text-xl transition-all duration-300 ${idx >= 3 ? 'opacity-20 scale-75' : 'scale-100 shadow-inner'}`}>
              {color}
            </div>
          ))}
        </div>
      </div>

      <div className="relative p-1.5 sm:p-3 bg-neutral-900 rounded-[2rem] border-2 border-neutral-800 shadow-2xl touch-none">
        <div 
          ref={gridContainerRef}
          className="relative grid grid-cols-6 grid-rows-6 gap-1 sm:gap-1.5"
          style={{ 
            width: `${cellSize * COLS + (COLS - 1) * (cellSize > 40 ? 6 : 4)}px`,
            height: `${cellSize * ROWS + (ROWS - 1) * (cellSize > 40 ? 6 : 4)}px`
          }}
        >
          <div className="absolute inset-0 pointer-events-none z-40 overflow-visible">
            {particles.map(p => (
              <div key={p.id} style={{ left: p.x, top: p.y, width: p.size, height: p.size, backgroundColor: p.color, opacity: p.life / 100, transform: `translate(-50%, -50%) rotate(${p.rotation}deg)` }} className="absolute rounded-full shadow-lg" />
            ))}
          </div>

          {grid.map((row, r) => row.map((cell, c) => (
            <motion.div
              key={`${r}-${c}`}
              whileTap={{ scale: 0.95 }}
              onClick={() => handleCellClick(r, c)}
              style={{ width: cellSize, height: cellSize, fontSize: `${cellSize * 0.6}px` }}
              className={`bg-neutral-950 rounded-lg sm:rounded-xl border transition-all duration-200 flex items-center justify-center cursor-pointer relative
                ${selected?.r === r && selected?.c === c ? 'border-yellow-500 scale-105 shadow-[0_0_12px_rgba(250,204,21,0.4)] z-10' : 'border-neutral-900 hover:border-neutral-700'}
                ${gameState === 'BOMBING' && cell ? 'animate-pulse-red' : ''}
                ${gameState === 'SPARKLING' && cell ? 'animate-pulse' : ''}
                ${gameState === 'SETTLEMENT' && cell ? 'scale-150 opacity-0 duration-700' : ''}
              `}
            >
              {cell}
              {!cell && <div className="w-1 h-1 bg-neutral-800 rounded-full opacity-30" />}
            </motion.div>
          )))}
        </div>
      </div>

      <div className="mt-3 sm:mt-4 w-full max-w-sm flex flex-col items-center bg-neutral-900/40 p-2 sm:p-4 rounded-xl border border-neutral-800/50 mb-2">
        <div className="text-[9px] font-black text-neutral-600 uppercase tracking-widest mb-2 sm:mb-3">FREE BUFFER</div>
        <div className="grid grid-cols-5 gap-3 w-full">
          {BALL_TYPES.map(t => (
            <div key={t} className="flex flex-col items-center gap-1">
              <span className="text-base sm:text-xl leading-none">{t}</span>
              <div className="flex gap-0.5 sm:gap-1">
                {Array.from({ length: BUDGET_PER_COLOR }).map((_, i) => (
                  <div key={i} className={`h-3 sm:h-4 w-1 sm:w-1.5 rounded-full ${i < (freeCounts[t] ?? 0) 
                    ? (t === '🔴' ? 'bg-red-500' : t === '🟡' ? 'bg-yellow-500' : t === '🔵' ? 'bg-blue-500' : t === '🟢' ? 'bg-green-500' : 'bg-slate-200')
                    : 'bg-neutral-800 opacity-10'}`} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-auto mb-6 flex flex-col items-center gap-4">
        {gameState === 'PLAYING' && (
           <button onClick={initGame} className="text-neutral-600 font-bold hover:text-neutral-400 text-[10px] tracking-widest uppercase transition-colors px-6 py-2.5 bg-neutral-900/50 rounded-full border border-neutral-800/30">重新洗牌</button>
        )}
      </div>

      <style>{`
        @keyframes pulse-red { 0%, 100% { border-color: #ef4444; } 50% { border-color: #ffffff; } }
        .animate-pulse-red { animation: pulse-red 0.5s infinite; }
        
        @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }
        .animate-pulse { animation: pulse 0.8s infinite; }
        
        @keyframes bounce { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-8px); } }
        .animate-bounce { animation: bounce 0.4s infinite; }
        
        .custom-scrollbar::-webkit-scrollbar {
          width: 4px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: #171717;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: #404040;
          border-radius: 10px;
        }
      `}</style>
    </div>
  );
};

const container = document.getElementById('root');
if (container) {
  const root = createRoot(container);
  root.render(<BallGame />);
}