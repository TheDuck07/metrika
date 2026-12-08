import React, { useState, useEffect, useRef } from 'react';
import { useStore } from '../context/StoreContext';
import { parseVoiceCommandLocally, ParsedVoiceItem } from '../utils/voiceParser';

interface VoiceRecorderModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface ParsedVoiceTransaction {
  tipo: 'venta' | 'compra' | 'gasto';
  items: ParsedVoiceItem[];
  metodoPago: 'efectivo' | 'qr';
  esFiado: boolean;
  clienteFiado?: string | null;
  confidence?: number;
}

const SAMPLE_COMMANDS = [
  'Vendí 2 Coca-Cola 2L y 3 kilos de arroz',
  'Venta de 2 panes a 1 Bs y 1 leche a 6.50 Bs',
  'Compré 10 kilos de arroz por 70 Bs y 2 aceites a 11 Bs',
  'Gasto de 45 bolivianos de luz',
  'Venta fiada de 1 aceite a Don Pedro',
  'Cobré 2 Coca-Colas con QR',
];

export const VoiceRecorderModal: React.FC<VoiceRecorderModalProps> = ({ isOpen, onClose }) => {
  const { products, recordScannedTransaction, showToast } = useStore();

  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [interimText, setInterimText] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [parsedTx, setParsedTx] = useState<ParsedVoiceTransaction | null>(null);
  const [audioFeedbackEnabled, setAudioFeedbackEnabled] = useState(true);
  const [speechApiSupported, setSpeechApiSupported] = useState(true);
  const [isOfflineVoice, setIsOfflineVoice] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [engineUsed, setEngineUsed] = useState<'gemini' | 'local'>('local');

  const recognitionRef = useRef<any>(null);

  // Initialize Web Speech Recognition
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const SpeechRecognition =
        (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (!SpeechRecognition) {
        setSpeechApiSupported(false);
      }
    }
  }, []);

  useEffect(() => {
    const handleOnline = () => setIsOfflineVoice(false);
    const handleOffline = () => setIsOfflineVoice(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      setTranscript('');
      setInterimText('');
      setParsedTx(null);
      setIsProcessing(false);
      if (speechApiSupported && (typeof navigator === 'undefined' || navigator.onLine)) {
        startListening();
      } else if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOfflineVoice(true);
      }
    } else {
      stopListening();
    }
    return () => {
      stopListening();
    };
  }, [isOpen, speechApiSupported]);

  const handleMicClick = () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setIsOfflineVoice(true);
      showToast('Modo Offline: Toca el recuadro de texto y usa el micrófono 🎙️ de tu teclado (Gboard).', 'info');
      const el = document.getElementById('voice-manual-input');
      if (el) el.focus();
      return;
    }
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  };

  const startListening = () => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setSpeechApiSupported(false);
      return;
    }

    try {
      if (recognitionRef.current) {
        recognitionRef.current.abort();
      }

      const recognition = new SpeechRecognition();
      recognition.lang = 'es-BO';
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        setIsListening(true);
        setTranscript('');
        setInterimText('');
      };

      recognition.onresult = (event: any) => {
        let interim = '';
        let final = '';

        for (let i = event.resultIndex; i < event.results.length; ++i) {
          if (event.results[i].isFinal) {
            final += event.results[i][0].transcript;
          } else {
            interim += event.results[i][0].transcript;
          }
        }

        if (interim) {
          setInterimText(interim);
        }

        if (final) {
          const clean = final.trim();
          setTranscript(clean);
          setInterimText('');
          processVoiceText(clean);
        }
      };

      recognition.onerror = (event: any) => {
        console.warn('Speech recognition error:', event.error);
        setIsListening(false);
        if (event.error === 'not-allowed') {
          showToast('Permiso de micrófono denegado. Puedes escribir o tocar los ejemplos abajo.', 'info');
        } else if (event.error === 'network') {
          setIsOfflineVoice(true);
          showToast('Modo Offline: Para dictar sin internet, usa el micrófono 🎙️ de tu teclado (Gboard).', 'info');
          const el = document.getElementById('voice-manual-input');
          if (el) el.focus();
        }
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch (err) {
      console.warn('Could not start speech recognition:', err);
      setIsListening(false);
    }
  };

  const stopListening = () => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignored
      }
      recognitionRef.current = null;
    }
    setIsListening(false);
  };

  const speakFeedback = (text: string) => {
    if (!audioFeedbackEnabled || typeof window === 'undefined' || !window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'es-ES';
      utterance.rate = 1.05;
      utterance.pitch = 1.0;
      window.speechSynthesis.speak(utterance);
    } catch (e) {
      console.warn('Speech synthesis error:', e);
    }
  };

  // Process text using Gemini endpoint first (if online), fallback to multi-product local NLP
  const processVoiceText = async (textToProcess: string) => {
    if (!textToProcess.trim()) return;
    setIsProcessing(true);

    // 1. Try Gemini endpoint ONLY if device is online
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 3000);

        const response = await fetch('/api/parse-voice', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            text: textToProcess,
            inventory: products.map((p) => ({
              id: p.id,
              name: p.name,
              price: p.price,
              unit: p.unit,
              category: p.category,
            })),
          }),
        });

        clearTimeout(timeoutId);

        if (response.ok) {
          const json = await response.json();
          if (json.success && json.data && Array.isArray(json.data.items) && json.data.items.length > 0) {
            const d = json.data;
            const mappedItems: ParsedVoiceItem[] = d.items.map((it: any, idx: number) => {
              const qty = Number(it.cantidad) > 0 ? Number(it.cantidad) : 1;
              const matchedProd = it.matchedProductId
                ? products.find((p) => p.id === it.matchedProductId)
                : undefined;

              let uPrice = Number(it.precioUnitario) > 0 ? Number(it.precioUnitario) : null;
              let sub = Number(it.subtotal) > 0 ? Number(it.subtotal) : null;

              if (uPrice === null && sub !== null) {
                uPrice = Math.round((sub / qty) * 100) / 100;
              } else if (uPrice !== null && sub === null) {
                sub = Math.round(uPrice * qty * 100) / 100;
              } else if (uPrice === null && matchedProd && matchedProd.price > 0) {
                uPrice = matchedProd.price;
                sub = Math.round(uPrice * qty * 100) / 100;
              }

              return {
                id: `gemini-item-${Date.now()}-${idx}`,
                name: String(it.producto || matchedProd?.name || 'Producto').trim(),
                quantity: qty,
                unit: it.unidad || matchedProd?.unit || 'ud',
                unitPrice: uPrice,
                subtotal: sub,
                category: it.categoria || matchedProd?.category || 'Abarrotes',
                matchedProductId: matchedProd ? matchedProd.id : null,
                priceSource: uPrice === null ? 'missing' : matchedProd ? 'inventory' : 'spoken_unit',
              };
            });

            setEngineUsed('gemini');
            setParsedTx({
              tipo: d.tipo || 'venta',
              items: mappedItems,
              metodoPago: d.metodoPago === 'qr' ? 'qr' : 'efectivo',
              esFiado: Boolean(d.esFiado),
              clienteFiado: d.clienteFiado || null,
              confidence: d.confidence || 0.9,
            });
            setIsProcessing(false);
            return;
          }
        }
      } catch {
        // Network timeout / offline: seamlessly use local multi-product parser
      }
    }

    // 2. 100% Offline Multi-Product Local NLP Parser (Never invents random data)
    setEngineUsed('local');
    const localResult = parseVoiceCommandLocally(textToProcess, products);

    setParsedTx({
      tipo: localResult.type,
      items: localResult.items,
      metodoPago: localResult.metodoPago,
      esFiado: localResult.esFiado,
      clienteFiado: localResult.clienteFiado || null,
      confidence: localResult.confidence === 'high' ? 0.95 : localResult.confidence === 'medium' ? 0.75 : 0.5,
    });
    setIsProcessing(false);
  };

  // Item editing helpers
  const updateItem = (itemId: string, patch: Partial<ParsedVoiceItem>) => {
    setParsedTx((prev) => {
      if (!prev) return null;
      const nextItems = prev.items.map((item) => {
        if (item.id !== itemId) return item;
        const updated = { ...item, ...patch };
        // Keep subtotal synced with quantity * unitPrice
        if ('quantity' in patch || 'unitPrice' in patch) {
          if (updated.unitPrice !== null && updated.unitPrice > 0 && updated.quantity > 0) {
            updated.subtotal = Math.round(updated.unitPrice * updated.quantity * 100) / 100;
          } else {
            updated.subtotal = null;
          }
        }
        return updated;
      });
      return { ...prev, items: nextItems };
    });
  };

  const removeItem = (itemId: string) => {
    setParsedTx((prev) => {
      if (!prev || prev.items.length <= 1) return prev;
      return { ...prev, items: prev.items.filter((i) => i.id !== itemId) };
    });
  };

  const addEmptyItem = () => {
    setParsedTx((prev) => {
      if (!prev) return null;
      const newItem: ParsedVoiceItem = {
        id: `voice-manual-${Date.now()}`,
        name: '',
        quantity: 1,
        unit: 'ud',
        unitPrice: null,
        subtotal: null,
        category: prev.tipo === 'gasto' ? 'Servicios' : 'Abarrotes',
        matchedProductId: null,
        priceSource: 'missing',
      };
      return { ...prev, items: [...prev.items, newItem] };
    });
  };

  const totalAmount = parsedTx
    ? Math.round(parsedTx.items.reduce((acc, it) => acc + (it.subtotal || 0), 0) * 100) / 100
    : 0;

  const hasInvalidItems = parsedTx
    ? parsedTx.items.some(
        (it) => !it.name.trim() || it.quantity <= 0 || it.unitPrice === null || it.unitPrice <= 0
      )
    : true;

  const handleConfirmTransaction = () => {
    if (!parsedTx || parsedTx.items.length === 0) return;

    if (hasInvalidItems || totalAmount <= 0) {
      showToast('Completa el nombre, cantidad y precio de cada producto antes de guardar.', 'warning');
      return;
    }

    const { tipo, items, metodoPago, esFiado, clienteFiado } = parsedTx;

    const baseTitle =
      items.length === 1
        ? `${items[0].quantity} ${items[0].unit}. ${items[0].name.trim()}`
        : items.map((it) => `${it.quantity} ${it.name.trim()}`).join(' + ');

    const displayTitle =
      tipo === 'venta' && esFiado && clienteFiado?.trim()
        ? `${baseTitle} (Fiado a ${clienteFiado.trim()})`
        : baseTitle;

    recordScannedTransaction({
      tipo,
      title: displayTitle,
      amount: totalAmount,
      category: items[0].category || (tipo === 'venta' ? 'Abarrotes' : tipo === 'compra' ? 'Mercadería' : 'Servicios'),
      paymentMethod: metodoPago,
      items: items.map((it) => ({
        producto: it.name.trim(),
        cantidad: it.quantity,
        unidad: it.unit,
        precioUnitario: it.unitPrice || 0,
        matchedProductId: it.matchedProductId || undefined,
      })),
    });

    const tipoLabel = tipo === 'venta' ? 'Venta' : tipo === 'compra' ? 'Compra' : 'Gasto';
    speakFeedback(
      `${tipoLabel} de ${items.length > 1 ? `${items.length} productos` : items[0].name} por ${totalAmount.toFixed(0)} bolivianos registrada`
    );

    onClose();
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Anotar por voz"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        className="bg-white dark:bg-[#1A1F26] text-[#252524] dark:text-white w-full max-w-lg rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 shadow-2xl border border-slate-200 dark:border-slate-800 animate-in fade-in zoom-in-95 duration-150 max-h-[90dvh] overflow-y-auto overscroll-contain modal-bottom-sheet"
        style={{ touchAction: 'pan-y' }}
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-[#8EA838] to-[#728A25] text-white flex items-center justify-center shadow-md">
              <span className="material-symbols-outlined text-2xl">mic</span>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-extrabold text-lg text-[#252524] dark:text-white leading-tight">
                  Anotar por Voz
                </h3>
                <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-[#F4F8E8] dark:bg-lime-950/60 text-[#5B781E] dark:text-[#B0CC5D] border border-[#B0CC5D]/50">
                  {engineUsed === 'gemini' ? 'Gemini IA' : 'Multi-Producto'}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Dicta uno o varios productos con cantidad y precio
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar dictado por voz"
            className="w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-300 flex items-center justify-center transition-colors cursor-pointer"
          >
            <span className="material-symbols-outlined text-lg">close</span>
          </button>
        </div>

        {/* Microphone Recording Visualizer */}
        <div className="mt-4 p-4 sm:p-5 rounded-3xl bg-gradient-to-b from-[#1E2530] via-[#252D3A] to-[#1A2029] text-white text-center relative overflow-hidden shadow-inner">
          <div className="relative z-10 flex flex-col items-center">
            <button
              type="button"
              onClick={handleMicClick}
              aria-label={isListening ? 'Detener micrófono' : 'Activar micrófono para dictar'}
              className={`w-18 h-18 sm:w-20 sm:h-20 rounded-full flex items-center justify-center transition-all cursor-pointer shadow-lg relative ${
                isListening
                  ? 'bg-[#EE754C] text-white scale-110 shadow-orange-500/50'
                  : 'bg-[#8EA838] hover:bg-[#9DB844] text-white hover:scale-105 shadow-lime-500/30'
              }`}
            >
              {isListening && (
                <span className="absolute inset-0 rounded-full bg-[#EE754C] animate-ping opacity-75"></span>
              )}
              <span className="material-symbols-outlined text-4xl relative z-10">
                {isListening ? 'mic' : 'mic_none'}
              </span>
            </button>

            <span className="mt-2.5 text-xs font-bold tracking-wide uppercase text-slate-300">
              {isListening
                ? '🔴 Escuchando... Habla ahora'
                : isOfflineVoice || (typeof navigator !== 'undefined' && !navigator.onLine)
                ? 'Modo sin internet (Offline)'
                : 'Toca el micrófono para hablar'}
            </span>

            <div className="mt-2.5 min-h-[42px] w-full max-w-sm px-3 py-2 rounded-xl bg-white/10 backdrop-blur-sm border border-white/10 text-center flex items-center justify-center">
              {isListening ? (
                <p className="text-sm font-medium text-[#B0CC5D] italic animate-pulse">
                  "{interimText || transcript || 'Esperando tu voz...'}"
                </p>
              ) : transcript ? (
                <p className="text-sm font-semibold text-white">"{transcript}"</p>
              ) : (
                <p className="text-xs text-slate-300">
                  Ej: "Vendí 2 Coca-Colas y 3 kilos de arroz a 9.50 Bs"
                </p>
              )}
            </div>

            {isProcessing && (
              <div className="mt-2 flex items-center gap-2 text-xs text-amber-300">
                <span className="w-3.5 h-3.5 border-2 border-amber-300/30 border-t-amber-300 rounded-full animate-spin"></span>
                <span>Identificando productos, cantidades y precios...</span>
              </div>
            )}
          </div>
        </div>

        {/* Offline voice guidance banner */}
        {(isOfflineVoice || (typeof navigator !== 'undefined' && !navigator.onLine)) && (
          <div className="mt-3 p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-2xl flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
            <span className="material-symbols-outlined text-amber-600 dark:text-amber-400 text-xl flex-shrink-0 mt-0.5">
              mic
            </span>
            <div>
              <p className="font-bold">Dictado por voz sin internet (Offline):</p>
              <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-0.5 leading-snug">
                Toca el recuadro de abajo y usa el <strong>micrófono 🎙️ de tu teclado</strong>. El detector local separará cada producto, cantidad y precio sin internet.
              </p>
            </div>
          </div>
        )}

        {/* Input manual / edit transcript */}
        <div className="mt-3">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-1">
            <span>O escribe o dicta con tu teclado:</span>
            <button
              type="button"
              onClick={() => setAudioFeedbackEnabled(!audioFeedbackEnabled)}
              className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 flex items-center gap-1 cursor-pointer"
            >
              <span className="material-symbols-outlined text-sm">
                {audioFeedbackEnabled ? 'volume_up' : 'volume_off'}
              </span>
              Voz: {audioFeedbackEnabled ? 'Sí' : 'No'}
            </button>
          </div>
          <div className="flex gap-2">
            <input
              id="voice-manual-input"
              type="text"
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  processVoiceText(transcript);
                }
              }}
              placeholder="Ej: 2 Coca-Cola y 3 panes a 1 Bs"
              className="flex-1 px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#20252D] text-[#252524] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2B7BBE]/20 focus:border-[#2B7BBE]"
            />
            <button
              type="button"
              onClick={() => processVoiceText(transcript)}
              disabled={!transcript.trim() || isProcessing}
              className="px-3.5 py-2 rounded-xl bg-[#2B7BBE] hover:bg-[#1D649D] disabled:bg-slate-200 dark:disabled:bg-slate-800 text-white disabled:text-slate-400 font-bold text-xs transition-colors cursor-pointer"
            >
              Detectar
            </button>
          </div>
        </div>

        {/* Sample voice command chips */}
        {!parsedTx && (
          <div className="mt-3">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block mb-1.5">
              Prueba rápida (1 o varios productos):
            </span>
            <div className="flex flex-wrap gap-1.5">
              {SAMPLE_COMMANDS.map((sample, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    setTranscript(sample);
                    processVoiceText(sample);
                  }}
                  className="text-[11px] px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-[#EAF3FA] dark:hover:bg-[#1E293B] hover:text-[#2B7BBE] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium transition-colors cursor-pointer text-left"
                >
                  "{sample}"
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Parsed Result Card (Multi-product support) */}
        {parsedTx && (
          <div className="mt-4 p-4 rounded-2xl bg-[#F6F8FA] dark:bg-[#13171D] border-2 border-[#2B7BBE]/30 animate-in fade-in duration-200 space-y-3">
            {/* Top row: Detected count + Tipo selector */}
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-black text-[#252524] dark:text-white uppercase tracking-wider">
                  {parsedTx.items.length === 1
                    ? '1 producto detectado'
                    : `${parsedTx.items.length} productos detectados`}
                </span>
              </div>
              <div className="flex gap-1">
                {(['venta', 'compra', 'gasto'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setParsedTx({ ...parsedTx, tipo: t })}
                    className={`text-[10px] font-black uppercase px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                      parsedTx.tipo === t
                        ? t === 'venta'
                          ? 'bg-[#8EA838] text-white'
                          : t === 'compra'
                          ? 'bg-[#EE754C] text-white'
                          : 'bg-rose-600 text-white'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            {/* Warning if any item is missing a price (never invented!) */}
            {parsedTx.items.some((it) => it.unitPrice === null || it.unitPrice <= 0) && (
              <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex items-center gap-2 text-xs text-amber-900 dark:text-amber-200">
                <span className="material-symbols-outlined text-amber-600 text-lg shrink-0">info</span>
                <span className="font-semibold leading-snug">
                  No inventamos precios al azar: ingresa el precio unitario en los productos marcados en naranja.
                </span>
              </div>
            )}

            {/* List of detected items */}
            <div className="space-y-2.5 max-h-64 overflow-y-auto pr-0.5">
              {parsedTx.items.map((item, idx) => {
                const missingPrice = item.unitPrice === null || item.unitPrice <= 0;
                return (
                  <div
                    key={item.id}
                    className={`p-3 rounded-xl bg-white dark:bg-[#1A1F26] border-2 transition-colors space-y-2 ${
                      missingPrice
                        ? 'border-[#EE754C]/70'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <span className="w-5 h-5 rounded-full bg-[#EAF3FA] dark:bg-blue-950/60 text-[#2B7BBE] dark:text-blue-300 font-black text-[10px] flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <input
                          type="text"
                          value={item.name}
                          onChange={(e) => updateItem(item.id, { name: e.target.value })}
                          placeholder="Nombre del producto"
                          className="flex-1 min-w-0 text-xs sm:text-sm font-black text-[#252524] dark:text-white bg-transparent border-b border-transparent focus:border-[#2B7BBE] focus:outline-none py-0.5"
                        />
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {item.matchedProductId ? (
                          <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded-full bg-[#F4F8E8] dark:bg-lime-950/60 text-[#5B781E] dark:text-[#B0CC5D] border border-[#B0CC5D]/40">
                            En stock
                          </span>
                        ) : missingPrice ? (
                          <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded-full bg-orange-50 dark:bg-orange-950/50 text-[#EE754C] border border-orange-200 dark:border-orange-800">
                            Falta precio
                          </span>
                        ) : null}

                        {parsedTx.items.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeItem(item.id)}
                            title="Quitar este producto"
                            className="w-6 h-6 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-rose-100 text-slate-400 hover:text-rose-600 flex items-center justify-center cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-sm">close</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Quantity, Unit Price & Subtotal row */}
                    <div className="grid grid-cols-3 gap-2 items-end">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-0.5">
                          Cant. ({item.unit})
                        </label>
                        <input
                          type="number"
                          step="any"
                          min="0.1"
                          value={item.quantity || ''}
                          onChange={(e) =>
                            updateItem(item.id, { quantity: parseFloat(e.target.value) || 0 })
                          }
                          className="w-full px-2 py-1.5 text-xs font-black rounded-lg border border-slate-300 dark:border-slate-700 bg-[#F6F8FA] dark:bg-[#20252D] text-[#252524] dark:text-white focus:outline-none focus:border-[#2B7BBE]"
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-0.5">
                          Precio Unit.
                        </label>
                        <div className="relative">
                          <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400">
                            Bs.
                          </span>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            placeholder="0.00"
                            value={item.unitPrice ?? ''}
                            onChange={(e) => {
                              const val = parseFloat(e.target.value);
                              updateItem(item.id, {
                                unitPrice: isNaN(val) ? null : val,
                                priceSource: isNaN(val) || val <= 0 ? 'missing' : 'spoken_unit',
                              });
                            }}
                            className={`w-full pl-7 pr-2 py-1.5 text-xs font-black rounded-lg border bg-[#F6F8FA] dark:bg-[#20252D] text-[#252524] dark:text-white focus:outline-none focus:border-[#2B7BBE] ${
                              missingPrice
                                ? 'border-[#EE754C] ring-1 ring-[#EE754C]/30'
                                : 'border-slate-300 dark:border-slate-700'
                            }`}
                          />
                        </div>
                      </div>

                      <div className="text-right pb-1">
                        <span className="block text-[10px] font-bold text-slate-400 uppercase">
                          Subtotal
                        </span>
                        <span className="text-xs sm:text-sm font-black text-[#2B7BBE] dark:text-[#60A5FA]">
                          {item.subtotal !== null ? `Bs. ${item.subtotal.toFixed(2)}` : '—'}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Add another product button */}
            <button
              type="button"
              onClick={addEmptyItem}
              className="w-full py-2 rounded-xl border border-dashed border-[#2B7BBE]/50 text-[#2B7BBE] dark:text-[#60A5FA] hover:bg-[#EAF3FA] dark:hover:bg-blue-950/30 text-xs font-black flex items-center justify-center gap-1 transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-base">add</span>
              <span>Agregar otro producto</span>
            </button>

            {/* Método de Pago y Fiado */}
            <div className="flex items-center justify-between pt-1 flex-wrap gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold text-slate-600 dark:text-slate-300">Pago:</span>
                <button
                  type="button"
                  onClick={() => setParsedTx({ ...parsedTx, metodoPago: 'efectivo' })}
                  className={`text-xs px-2.5 py-1 rounded-lg font-bold cursor-pointer ${
                    parsedTx.metodoPago === 'efectivo'
                      ? 'bg-[#F4F8E8] dark:bg-lime-950/60 text-[#5B781E] dark:text-[#B0CC5D] border border-[#B0CC5D]'
                      : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                  }`}
                >
                  💵 Efectivo
                </button>
                <button
                  type="button"
                  onClick={() => setParsedTx({ ...parsedTx, metodoPago: 'qr' })}
                  className={`text-xs px-2.5 py-1 rounded-lg font-bold cursor-pointer ${
                    parsedTx.metodoPago === 'qr'
                      ? 'bg-[#EAF3FA] dark:bg-blue-950/60 text-[#2B7BBE] dark:text-blue-300 border border-[#2B7BBE]'
                      : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                  }`}
                >
                  📱 QR
                </button>
              </div>

              {parsedTx.tipo === 'venta' && (
                <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={parsedTx.esFiado}
                    onChange={(e) => setParsedTx({ ...parsedTx, esFiado: e.target.checked })}
                    className="w-4 h-4 rounded text-[#EE754C] focus:ring-[#EE754C]"
                  />
                  <span>¿Venta Fiada?</span>
                </label>
              )}
            </div>

            {/* Nombre cliente fiado si aplica */}
            {parsedTx.tipo === 'venta' && parsedTx.esFiado && (
              <div className="pt-1">
                <label className="block text-[11px] font-bold text-amber-800 dark:text-amber-300 uppercase mb-0.5">
                  Nombre del Cliente Fiado
                </label>
                <input
                  type="text"
                  value={parsedTx.clienteFiado || ''}
                  onChange={(e) => setParsedTx({ ...parsedTx, clienteFiado: e.target.value })}
                  placeholder="Ej: Don Pedro, Sra. Carmen"
                  className="w-full px-3 py-1.5 text-sm rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/30 text-[#252524] dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                />
              </div>
            )}

            {/* Grand Total & Action Buttons */}
            <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-700 flex gap-2">
              <button
                type="button"
                onClick={startListening}
                className="px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-base">mic</span>
                <span>Repetir</span>
              </button>

              <button
                type="button"
                onClick={handleConfirmTransaction}
                disabled={hasInvalidItems || totalAmount <= 0}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#2B7BBE] hover:bg-[#1D649D] disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white font-extrabold text-sm shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
              >
                <span className="material-symbols-outlined text-lg">check_circle</span>
                <span>
                  Anotar {parsedTx.tipo === 'venta' ? '+Bs.' : '-Bs.'} {totalAmount.toFixed(2)}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
