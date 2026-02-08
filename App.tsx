import React, { useState, useRef, useEffect } from 'react';
import { GoogleGenAI, Modality } from '@google/genai';
import { 
  Upload, FileText, Play, Pause, RefreshCw, Trash2, 
  Download, Settings2, Sparkles, AlertCircle, 
  CheckCircle2, Loader2, Merge, Eye, EyeOff, Square, CheckSquare,
  Clock, Dices, Layers, Key, Edit3
} from 'lucide-react';

import { TtsChunk, VoiceName, SAMPLE_RATE } from './types';
import { splitTextIntoChunks } from './utils/textUtils';
import { decodeAudioData, audioBufferToWav, mergeAudioBuffers } from './utils/audioUtils';
import { ApiKeyModal } from './components/ApiKeyModal';
import { VoiceSelector } from './components/VoiceSelector';

function App() {
  // Store raw string for UI in modal
  const [rawApiKeyInput, setRawApiKeyInput] = useState<string>(() => localStorage.getItem('gemini_api_keys_raw') || '');
  // Store parsed keys array
  const [apiKeys, setApiKeys] = useState<string[]>([]);
  // Current index
  const [currentKeyIndex, setCurrentKeyIndex] = useState<number>(0);
  
  // Refs for access inside async loops/closures
  const apiKeysRef = useRef<string[]>([]);
  const currentKeyIndexRef = useRef<number>(0);
  
  // CRITICAL: Ref to track current chunks state instantly inside async loops
  const chunksRef = useRef<TtsChunk[]>([]);

  const [showApiKeyModal, setShowApiKeyModal] = useState(false);
  
  const [chunks, setChunks] = useState<TtsChunk[]>([]);
  const [selectedVoice, setSelectedVoice] = useState<VoiceName>(VoiceName.Kore);
  const [globalPrompt, setGlobalPrompt] = useState<string>('');
  const [seed, setSeed] = useState<number>(42);
  // Store the last uploaded filename to use as the default merge name
  const [projectName, setProjectName] = useState<string>('merged_audio');
  
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  
  // Batch processing states
  const [isBatchGenerating, setIsBatchGenerating] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{current: number, total: number, status: string} | null>(null);
  
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  // Initialize keys on load
  useEffect(() => {
    const savedRaw = localStorage.getItem('gemini_api_keys_raw');
    // Backward compatibility check: check for old single key key
    const oldSingleKey = localStorage.getItem('gemini_api_key');
    
    let initialRaw = '';
    if (savedRaw) {
      initialRaw = savedRaw;
    } else if (oldSingleKey) {
      initialRaw = oldSingleKey;
    }

    if (initialRaw) {
      setRawApiKeyInput(initialRaw);
      const parsed = parseKeys(initialRaw);
      setApiKeys(parsed);
      apiKeysRef.current = parsed;
    } else {
      setShowApiKeyModal(true);
    }
  }, []);

  // Sync chunks state to Ref
  useEffect(() => {
    chunksRef.current = chunks;
  }, [chunks]);

  const parseKeys = (input: string): string[] => {
    if (!input) return [];
    // Robust parsing: split by newline, comma, or space
    return input.split(/[\n,\s]+/).map(k => k.trim()).filter(k => k.length > 0);
  };

  const getAudioContext = () => {
    if (!audioCtxRef.current) {
      audioCtxRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({
        sampleRate: SAMPLE_RATE
      });
    }
    return audioCtxRef.current;
  };

  const handleApiKeySave = (rawInput: string) => {
    setRawApiKeyInput(rawInput);
    localStorage.setItem('gemini_api_keys_raw', rawInput);
    
    const parsed = parseKeys(rawInput);
    setApiKeys(parsed);
    apiKeysRef.current = parsed;
    
    // Reset index on new save
    setCurrentKeyIndex(0);
    currentKeyIndexRef.current = 0;
    
    setShowApiKeyModal(false);
  };

  const rotateKey = () => {
    if (apiKeysRef.current.length <= 1) return false;
    
    // Circular rotation: (current + 1) % length
    const nextIndex = (currentKeyIndexRef.current + 1) % apiKeysRef.current.length;
    currentKeyIndexRef.current = nextIndex;
    setCurrentKeyIndex(nextIndex);
    return true;
  };

  const maskKey = (key?: string) => {
    if (!key || key.length < 12) return '...';
    return `${key.substring(0, 4)}...${key.substring(key.length - 6)}`;
  };

  const processFileContent = (text: string, filename: string) => {
    if (text) {
      // Remove extension from filename for display
      const nameWithoutExt = filename.replace(/\.[^/.]+$/, "");
      setProjectName(nameWithoutExt);

      const textChunks = splitTextIntoChunks(text);
      const newChunks: TtsChunk[] = textChunks.map((chunkText, idx) => ({
        id: crypto.randomUUID(),
        index: chunks.length + idx + 1, // Continue numbering
        text: chunkText,
        status: 'pending',
        audioBlob: null,
        duration: 0,
        selected: true,
        isTextVisible: false,
        originFilename: nameWithoutExt
      }));
      setChunks(prev => [...prev, ...newChunks]);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      processFileContent(event.target?.result as string, file.name);
    };
    reader.readAsText(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Drag and Drop Handlers
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('text/')) {
       const reader = new FileReader();
       reader.onload = (event) => {
         processFileContent(event.target?.result as string, file.name);
       };
       reader.readAsText(file);
    } else if (file) {
      alert("Please upload a valid text file (.txt)");
    }
  };

  const toggleSelection = (id: string) => {
    setChunks(prev => prev.map(c => {
      if (c.id !== id) return c;
      // Disable toggling if already successful
      if (c.status === 'success') return c;
      return { ...c, selected: !c.selected };
    }));
  };

  const toggleTextVisibility = (id: string) => {
    setChunks(prev => prev.map(c => c.id === id ? { ...c, isTextVisible: !c.isTextVisible } : c));
  };

  const updateChunkText = (id: string, newText: string) => {
    setChunks(prev => prev.map(c => {
      if (c.id === id) {
        // If text is changed and status was success, reset it to pending because audio is now stale
        const isChanged = c.text !== newText;
        return {
            ...c,
            text: newText,
            status: isChanged && c.status === 'success' ? 'pending' : c.status,
            audioBlob: isChanged && c.status === 'success' ? null : c.audioBlob,
            duration: isChanged && c.status === 'success' ? 0 : c.duration,
        };
      }
      return c;
    }));
  };

  const toggleSelectAll = () => {
    // Only verify "all selected" state against pending chunks
    const pendingChunks = chunks.filter(c => c.status !== 'success');
    const allPendingSelected = pendingChunks.length > 0 && pendingChunks.every(c => c.selected);
    
    setChunks(prev => prev.map(c => {
      // If success, force unselected (or keep false)
      if (c.status === 'success') return { ...c, selected: false };
      // Otherwise toggle based on the pending group state
      return { ...c, selected: !allPendingSelected };
    }));
  };

  // Modified to return success/fail and throw error for batch handling
  // Added `retryAttempt` to modify text slightly to bypass cache
  const generateAudio = async (chunkId: string, throwOnError = false, retryAttempt = 0): Promise<boolean> => {
    // Check ref directly for latest keys
    if (apiKeysRef.current.length === 0) {
      setShowApiKeyModal(true);
      return false;
    }

    // Capture the current key being used with bounds checking
    let keyIndex = currentKeyIndexRef.current;
    if (keyIndex >= apiKeysRef.current.length) {
      keyIndex = 0;
      currentKeyIndexRef.current = 0;
      setCurrentKeyIndex(0);
    }
    const activeKey = apiKeysRef.current[keyIndex];

    const chunk = chunksRef.current.find(c => c.id === chunkId);
    if (!chunk) return false;

    setChunks(prev => prev.map(c => c.id === chunkId ? { 
      ...c, 
      status: 'generating', 
      errorMessage: undefined,
      usedApiKey: activeKey // Store the key being attempted
    } : c));

    try {
      const ai = new GoogleGenAI({ apiKey: activeKey });
      
      // CACHE BUSTING: If retrying (attempt > 0), append a space to the text.
      // This changes the hash of the request, preventing the server from returning 
      // the same cached "500 Internal Error" for a specific text segment.
      let textToGen = chunk.text;
      if (retryAttempt > 0) {
        textToGen = textToGen + " ".repeat(retryAttempt); 
      }

      // Add Global prompt if exists
      const finalPrompt = globalPrompt ? `Style: ${globalPrompt}. Text: ${textToGen}` : textToGen;

      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash-preview-tts',
        contents: [{
            parts: [{ text: finalPrompt }]
        }],
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: selectedVoice }
            }
          },
          // Adding seed ensures consistency across requests with same parameters
          seed: seed 
        }
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      
      if (!base64Audio) {
        throw new Error('No audio data received from Gemini.');
      }

      const ctx = getAudioContext();
      const audioBuffer = await decodeAudioData(base64Audio, ctx);
      const wavBlob = audioBufferToWav(audioBuffer);

      setChunks(prev => prev.map(c => c.id === chunkId ? {
        ...c,
        status: 'success',
        audioBlob: wavBlob,
        duration: audioBuffer.duration,
        selected: false, // Auto unselect on success
        usedApiKey: activeKey // Ensure the successful key is recorded
      } : c));
      
      return true;

    } catch (error: any) {
      console.error(error);
      
      // Attempt to parse JSON error message from the API
      let errMsg = error.message || "Unknown error";
      
      try {
        if (typeof errMsg === 'string' && errMsg.trim().startsWith('{')) {
           const parsed = JSON.parse(errMsg);
           if (parsed.error) {
              errMsg = parsed.error.message || parsed.error.status || `Error ${parsed.error.code}`;
           }
        }
      } catch (e) {
        // parsing failed
      }

      // Add common error codes to message for easier detection
      if (errMsg.includes('429') || errMsg.includes('RESOURCE_EXHAUSTED')) errMsg = "Quota exceeded (429)";
      else if (errMsg.includes('503')) errMsg = "Server overloaded (503)";
      else if (errMsg.includes('500') || errMsg.includes('INTERNAL')) errMsg = "Internal Error (500)";
      else if (errMsg.includes('API_KEY') || errMsg.includes('403') || errMsg.includes('PERMISSION_DENIED')) errMsg = "Invalid API Key (403)";
      else if (errMsg.includes('400') || errMsg.includes('INVALID_ARGUMENT')) errMsg = "Bad Request (400)";
      else if (errMsg.includes('SAFETY')) errMsg = "Safety filter triggered";
      
      setChunks(prev => prev.map(c => c.id === chunkId ? {
        ...c,
        status: 'error',
        errorMessage: errMsg,
        usedApiKey: activeKey 
      } : c));

      if (throwOnError) {
        // Pass the refined error message up
        throw new Error(errMsg); 
      }
      return false;
    }
  };

  const playAudio = (chunk: TtsChunk) => {
    if (!chunk.audioBlob) return;

    if (playingId === chunk.id && audioRef.current) {
      audioRef.current.pause();
      setPlayingId(null);
      return;
    }

    if (audioRef.current) {
      audioRef.current.pause();
    }

    const url = URL.createObjectURL(chunk.audioBlob);
    const audio = new Audio(url);
    audioRef.current = audio;
    
    audio.onended = () => {
      setPlayingId(null);
      URL.revokeObjectURL(url);
    };
    
    audio.play();
    setPlayingId(chunk.id);
  };

  const downloadAudio = (chunk: TtsChunk) => {
    if (!chunk.audioBlob) return;
    const url = URL.createObjectURL(chunk.audioBlob);
    const a = document.createElement('a');
    a.href = url;
    // Set filename to: original_name - index.wav
    a.download = `${chunk.originFilename} - ${chunk.index}.wav`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const deleteChunk = (id: string) => {
    if (playingId === id && audioRef.current) {
      audioRef.current.pause();
      setPlayingId(null);
    }
    setChunks(prev => prev.filter(c => c.id !== id));
  };

  const clearAll = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      setPlayingId(null);
    }
    setChunks([]);
    setProjectName('merged_audio');
  };

  const mergeAll = async () => {
    const readyChunks = chunks.filter(c => c.status === 'success' && c.audioBlob);
    if (readyChunks.length === 0) return;

    try {
      const ctx = getAudioContext();
      const buffers: AudioBuffer[] = [];

      for (const chunk of readyChunks) {
        if (chunk.audioBlob) {
          const arrayBuffer = await chunk.audioBlob.arrayBuffer();
          const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
          buffers.push(audioBuffer);
        }
      }

      const mergedBuffer = mergeAudioBuffers(buffers, ctx);
      const mergedBlob = audioBufferToWav(mergedBuffer);
      
      const url = URL.createObjectURL(mergedBlob);
      const a = document.createElement('a');
      a.href = url;
      // Set filename to: original_name.wav
      a.download = `${projectName}.wav`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error("Merge failed", e);
      alert("Failed to merge audio files.");
    }
  };

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

  // AGGRESSIVE INFINITE LOOP BATCH GENERATOR
  const generateSelected = async () => {
    if (isBatchGenerating) return;
    
    // We start with the list of selected chunks at this moment
    const selectedChunks = chunks.filter(c => c.selected && c.status !== 'success');
    if (selectedChunks.length === 0) return;

    setIsBatchGenerating(true);
    setBatchProgress({ current: 0, total: selectedChunks.length, status: 'Starting...' });

    for (let i = 0; i < selectedChunks.length; i++) {
      const chunk = selectedChunks[i];
      let chunkSuccess = false;
      let singleKeyRetryCount = 0;
      let keysTriedForThisChunk = 0;

      // Infinite loop for the chunk until success or manual break (if single key fails too much)
      while (!chunkSuccess) {
        // Check if deleted
        if (!chunksRef.current.find(c => c.id === chunk.id)) {
          console.log(`Chunk ${chunk.id} was deleted, skipping.`);
          break;
        }

        setBatchProgress({ 
          current: i + 1, 
          total: selectedChunks.length, 
          status: `Generating part ${chunk.index}...` 
        });

        try {
          // Pass retryAttempt (singleKeyRetryCount) for basic cache busting if staying on same key
          await generateAudio(chunk.id, true, singleKeyRetryCount);
          chunkSuccess = true;
          keysTriedForThisChunk = 0; // Reset on success
          await delay(500); // Polite delay between successes
        } catch (error: any) {
          const errMsg = error.message || '';
          console.warn(`Attempt failed: ${errMsg}`);

          // DETERMINE IF WE SHOULD SKIP OR RETRY
          // Recoverable errors: Quota (429), Server Error (500, 503), Invalid API Key (403)
          const isRecoverableError = 
             errMsg.includes('Quota') || 
             errMsg.includes('overloaded') || 
             errMsg.includes('Internal Error') ||
             errMsg.includes('Invalid API Key') || // Treat Invalid Key as recoverable by rotation
             errMsg.includes('403');

          // If NOT recoverable (e.g. Safety, 400 Bad Request, etc.), we SKIP this chunk.
          // generateAudio has already marked it as 'error' in state with the message.
          if (!isRecoverableError) {
             console.log(`Non-recoverable error (${errMsg}). Skipping chunk ${chunk.index}.`);
             break; // BREAK the while loop to proceed to the next chunk in the for loop
          }

          // ROTATION LOGIC (Only for Recoverable/Quota/Bad Key errors):
          // If we have more than 1 key, we ALWAYS rotate on error.
          if (apiKeysRef.current.length > 1) {
             const prevIndex = currentKeyIndexRef.current;
             rotateKey();
             keysTriedForThisChunk++;
             
             // STOP LOGIC:
             // If we have cycled through ALL keys in the list for this single chunk and all failed,
             // we PAUSE the batch generation.
             if (keysTriedForThisChunk >= apiKeysRef.current.length) {
                console.log("All keys failed for this chunk (Quota/Server/Key error). Stopping batch.");
                setBatchProgress(null);
                setIsBatchGenerating(false);
                alert(`Batch generation paused at Part ${chunk.index}: All available API keys failed.`);
                return; // STOP EXECUTION COMPLETELY
             } else {
                 console.log(`Switched from key ${prevIndex} to ${currentKeyIndexRef.current} due to error.`);
                 setBatchProgress({ 
                   current: i + 1, 
                   total: selectedChunks.length, 
                   status: `Switching Key (${prevIndex + 1} -> ${currentKeyIndexRef.current + 1})...` 
                 });
                 await delay(300); // Fast switch delay
             }
             continue; // Loop again immediately with new key
          } 
          
          // SINGLE KEY FALLBACK:
          // If user only provided 1 key, we use exponential backoff and eventually fail/stop.
          else {
             singleKeyRetryCount++;
             if (singleKeyRetryCount > 10) {
               console.error("Max retries reached for single key.");
               setBatchProgress(null);
               setIsBatchGenerating(false);
               alert(`Batch generation stopped at Part ${chunk.index}: Max retries reached.`);
               return; // STOP EXECUTION
             }
             
             const waitTime = 1000 * Math.pow(2, singleKeyRetryCount);
             setBatchProgress({ 
               current: i + 1, 
               total: selectedChunks.length, 
               status: `Error. Retrying (${singleKeyRetryCount})...` 
             });
             await delay(waitTime);
          }
        }
      }
    }

    setIsBatchGenerating(false);
    setBatchProgress(null);
  };

  const pendingChunks = chunks.filter(c => c.status !== 'success');
  const isAllPendingSelected = pendingChunks.length > 0 && pendingChunks.every(c => c.selected);

  return (
    <div 
      className="flex flex-col h-screen bg-slate-900 text-slate-200"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <ApiKeyModal 
        isOpen={showApiKeyModal} 
        onSave={handleApiKeySave} 
        onClose={() => setShowApiKeyModal(false)}
        initialKey={rawApiKeyInput}
      />

      {/* Header */}
      <header className="flex-none bg-slate-850 border-b border-slate-800 p-4">
        <div className="max-w-6xl mx-auto flex justify-between items-center">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center shadow-lg shadow-indigo-500/20">
              <Sparkles className="text-white w-5 h-5" />
            </div>
            <h1 className="text-lg font-bold text-white tracking-tight">AudioSpark <span className="text-slate-500 font-normal">Studio</span></h1>
          </div>
          
          <button 
            onClick={() => setShowApiKeyModal(true)}
            className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-800 border border-slate-700 hover:bg-slate-700 hover:border-slate-600 transition-all text-xs font-medium text-slate-400 hover:text-white"
          >
            <div className={`w-2 h-2 rounded-full ${apiKeys.length > 0 ? 'bg-emerald-500' : 'bg-red-500'}`} />
            <span className="hidden sm:inline">
              {apiKeys.length > 0 ? `Key ${currentKeyIndex + 1}/${apiKeys.length}` : 'No Keys'}
            </span>
            <Settings2 className="w-3.5 h-3.5 ml-1" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-hidden flex flex-col max-w-6xl mx-auto w-full p-4 lg:p-6 gap-6">
        
        {/* Controls */}
        <div className="flex-none grid grid-cols-1 md:grid-cols-12 gap-6">
          <div className="md:col-span-7 flex flex-col gap-3">
            <div className="flex items-center justify-between text-slate-400 text-sm font-medium">
              <div className="flex items-center gap-2">
                <Settings2 className="w-4 h-4" />
                <span>Global Style Direction</span>
              </div>
              <div className="flex items-center gap-2" title="Fixed seed ensures consistent voice style across chunks">
                <Dices className="w-4 h-4 text-slate-500" />
                <label className="text-xs">Seed:</label>
                <input 
                  type="number" 
                  value={seed}
                  onChange={(e) => setSeed(parseInt(e.target.value) || 0)}
                  className="w-16 bg-slate-800 border border-slate-700 rounded px-2 py-0.5 text-xs text-center text-white focus:border-indigo-500 outline-none"
                />
              </div>
            </div>
            <input
              type="text"
              value={globalPrompt}
              onChange={(e) => setGlobalPrompt(e.target.value)}
              placeholder="E.g., A warm, emotionally expressive young female narrator..."
              className="w-full h-16 bg-[#111827] border border-slate-700 rounded-xl px-4 text-slate-200 placeholder-slate-600 focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 outline-none transition-all"
            />
          </div>
          <div className="md:col-span-5">
            <VoiceSelector selectedVoice={selectedVoice} onSelect={setSelectedVoice} />
          </div>
        </div>

        {/* Files Toolbar */}
        <div className="flex-none flex items-center justify-between pt-4">
          <div className="flex items-center gap-4">
             {chunks.length > 0 && (
              <button 
                onClick={toggleSelectAll}
                className="flex items-center gap-2 text-sm text-slate-400 hover:text-white transition-colors"
              >
                {isAllPendingSelected ? <CheckSquare className="w-5 h-5 text-indigo-400" /> : <Square className="w-5 h-5" />}
                <span>Select All Pending</span>
              </button>
            )}
            <div className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-slate-400" />
              <h2 className="text-lg font-semibold text-white">Files ({chunks.length})</h2>
            </div>
          </div>
          
          <div className="flex items-center gap-3">
            {chunks.length > 0 && (
              <>
                {/* Batch Status Indicator */}
                {isBatchGenerating && batchProgress && (
                  <div className="flex items-center gap-2 px-3 py-2 bg-slate-800 rounded-lg text-xs font-medium text-slate-300 border border-slate-700 animate-pulse">
                     <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
                     <span>{batchProgress.current}/{batchProgress.total}: {batchProgress.status}</span>
                  </div>
                )}

                 <button 
                  onClick={generateSelected}
                  disabled={isBatchGenerating}
                  className="flex items-center gap-2 px-4 py-2 bg-emerald-600/10 text-emerald-400 border border-emerald-600/20 hover:bg-emerald-600/20 rounded-lg text-sm font-medium transition-all disabled:opacity-50 disabled:cursor-wait"
                >
                  {isBatchGenerating ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4 fill-emerald-400" />}
                  <span>{isBatchGenerating ? 'Processing...' : 'Generate Selected'}</span>
                </button>
                <button 
                  onClick={mergeAll}
                  className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm font-medium shadow-lg shadow-indigo-500/20 transition-all"
                >
                  <Merge className="w-4 h-4" />
                  <span>Merge All</span>
                </button>
                <button 
                  onClick={clearAll}
                  className="text-slate-500 hover:text-red-400 text-sm font-medium transition-colors px-2"
                >
                  Clear All
                </button>
              </>
            )}
          </div>
        </div>

        {/* Drop Zone / List */}
        <div className={`
          flex-1 min-h-0 bg-[#0F1623] border rounded-2xl overflow-hidden flex flex-col relative transition-all
          ${isDragging ? 'border-indigo-500 bg-indigo-900/10 ring-2 ring-indigo-500/20' : 'border-slate-800'}
        `}>
          
          {chunks.length === 0 ? (
            <div 
              onClick={() => fileInputRef.current?.click()}
              className="flex-1 flex flex-col items-center justify-center m-4 cursor-pointer group"
            >
              <div className="w-20 h-20 rounded-full bg-slate-800 flex items-center justify-center mb-6 group-hover:scale-110 transition-transform duration-300 shadow-xl border border-slate-700 group-hover:border-indigo-500/50">
                <Upload className="w-10 h-10 text-indigo-400" />
              </div>
              <h3 className="text-xl font-semibold text-white mb-2">Drag & Drop text files here</h3>
              <p className="text-slate-500">or click to browse (.txt supported)</p>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {chunks.map((chunk) => (
                <div 
                  key={chunk.id} 
                  className={`
                    flex flex-col rounded-xl border transition-all duration-200
                    ${chunk.status === 'generating' ? 'bg-indigo-900/10 border-indigo-500/30' : 'bg-[#1a2233] border-slate-800 hover:border-slate-700'}
                  `}
                >
                  <div className="flex items-center gap-4 p-4">
                    {/* Checkbox */}
                    <button 
                      onClick={() => toggleSelection(chunk.id)} 
                      disabled={chunk.status === 'success'}
                      className="flex-none disabled:opacity-30 disabled:cursor-not-allowed transition-opacity"
                    >
                      {chunk.selected 
                        ? <CheckSquare className="w-5 h-5 text-indigo-500" /> 
                        : <Square className="w-5 h-5 text-slate-600 hover:text-slate-400" />
                      }
                    </button>

                    {/* Status Icon */}
                    <div className="flex-none">
                      {chunk.status === 'success' ? (
                        <CheckCircle2 className="w-6 h-6 text-emerald-500" />
                      ) : chunk.status === 'generating' ? (
                        <Loader2 className="w-6 h-6 text-indigo-400 animate-spin" />
                      ) : chunk.status === 'error' ? (
                        <AlertCircle className="w-6 h-6 text-red-500" />
                      ) : (
                        <div className="w-6 h-6 rounded-full border-2 border-slate-600" />
                      )}
                    </div>

                    {/* Info */}
                    <div className="flex-1 min-w-0 flex items-center gap-3 overflow-hidden">
                      <span className="font-medium text-slate-200 shrink-0">
                        {chunk.originFilename} - {chunk.index}
                      </span>
                      
                      <span className="text-xs text-slate-500 bg-slate-800 px-1.5 py-0.5 rounded border border-slate-700 shrink-0">
                        {chunk.text.length} chars
                      </span>

                      {chunk.duration > 0 && (
                        <span className="text-xs text-indigo-400 font-mono bg-indigo-400/10 px-2 py-0.5 rounded shrink-0">
                          {formatTime(chunk.duration)}
                        </span>
                      )}

                      {/* API Key Display */}
                      {chunk.usedApiKey && (
                        <div className="flex items-center gap-1 text-xs text-slate-400 bg-slate-800/80 px-2 py-0.5 rounded border border-slate-700/80 font-mono shrink-0" title={chunk.usedApiKey}>
                          <Key className="w-3 h-3 text-slate-500" />
                          <span>{maskKey(chunk.usedApiKey)}</span>
                        </div>
                      )}

                      {/* Error Message - Expanded with truncate and tooltip */}
                      {chunk.errorMessage && (
                        <div className="flex items-center gap-1 text-xs text-red-400 bg-red-400/10 px-2 py-0.5 rounded border border-red-400/20 max-w-[200px] sm:max-w-[300px]" title={chunk.errorMessage}>
                          <AlertCircle className="w-3 h-3 shrink-0" />
                          <span className="truncate">{chunk.errorMessage}</span>
                        </div>
                      )}
                    </div>

                    {/* Controls */}
                    <div className="flex items-center gap-2 shrink-0">
                       {/* Eye/Edit Toggle */}
                      <button 
                        onClick={() => toggleTextVisibility(chunk.id)}
                        className={`p-2 rounded-lg transition-colors ${chunk.isTextVisible ? 'text-indigo-400 bg-indigo-400/10' : 'text-slate-500 hover:text-slate-300'}`}
                        title={chunk.isTextVisible ? "Hide Text" : "Edit/View Text"}
                      >
                        {chunk.isTextVisible ? <Edit3 className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                      </button>

                      <div className="w-px h-6 bg-slate-700 mx-1" />

                      {chunk.status === 'success' ? (
                        <>
                          <button 
                            onClick={() => playAudio(chunk)}
                            className="p-2 text-slate-400 hover:text-white hover:bg-slate-700 rounded-lg transition-colors"
                            title="Play"
                          >
                            {playingId === chunk.id ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
                          </button>
                          <button 
                            onClick={() => downloadAudio(chunk)}
                            className="p-2 text-slate-400 hover:text-indigo-400 hover:bg-slate-700 rounded-lg transition-colors"
                            title="Download"
                          >
                            <Download className="w-5 h-5" />
                          </button>
                        </>
                      ) : (
                        <button 
                          onClick={() => generateAudio(chunk.id)}
                          disabled={chunk.status === 'generating'}
                          className="p-2 text-slate-400 hover:text-indigo-400 hover:bg-slate-700 rounded-lg transition-colors disabled:opacity-50"
                          title="Generate Single"
                        >
                          <RefreshCw className={`w-5 h-5 ${chunk.status === 'generating' ? 'animate-spin' : ''}`} />
                        </button>
                      )}
                      
                      <button 
                        onClick={() => deleteChunk(chunk.id)}
                        className="p-2 text-slate-600 hover:text-red-400 hover:bg-red-400/10 rounded-lg transition-colors"
                        title="Delete"
                      >
                        <Trash2 className="w-5 h-5" />
                      </button>
                    </div>
                  </div>
                  
                  {/* Expanded Text View with Editor */}
                  {chunk.isTextVisible && (
                    <div className="px-14 pb-4 animate-in slide-in-from-top-2 duration-200">
                      <div className="relative">
                        <textarea
                          value={chunk.text}
                          onChange={(e) => updateChunkText(chunk.id, e.target.value)}
                          className="w-full bg-[#111827] rounded-lg p-3 text-sm text-slate-300 font-mono border border-slate-700/50 shadow-inner focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 outline-none resize-y min-h-[100px] transition-all"
                          spellCheck={false}
                          placeholder="Enter text to synthesize..."
                        />
                         <div className="absolute bottom-3 right-3 flex items-center gap-2 pointer-events-none">
                            <span className="text-[10px] text-slate-600 bg-[#111827]/80 px-1 rounded backdrop-blur-sm">
                              {chunk.text.length} chars
                            </span>
                        </div>
                      </div>
                      <div className="flex justify-between mt-2">
                        <span className="text-[11px] text-slate-500 italic">
                          {chunk.status === 'success' 
                            ? "Editing will require regeneration." 
                            : "Edit text before generating."}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              ))}
              
               <div 
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-slate-800 rounded-xl p-4 flex items-center justify-center gap-3 cursor-pointer hover:bg-slate-800/50 hover:border-slate-700 transition-colors text-slate-500 hover:text-slate-300"
              >
                <Upload className="w-5 h-5" />
                <span className="text-sm font-medium">Add more files</span>
              </div>
            </div>
          )}

          {/* Hidden Input */}
          <input 
            type="file" 
            ref={fileInputRef} 
            onChange={handleFileUpload} 
            accept=".txt" 
            className="hidden" 
          />
        </div>
      </main>
    </div>
  );
}

export default App;