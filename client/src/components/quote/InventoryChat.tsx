import { PreliminaryEstimateNotice } from "./TruckSizeNotice";
import type { SizeConstraintEvidence } from "@shared/truckSizeConstraint";
import { quoteRecoveryKind, quoteRecoveryMessage } from "@shared/quoteLimitRecovery";
import { useState, useRef, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { claraAncillaryChangesInput, type ClaraAncillaryChange, type ClaraAncillaryState } from "@shared/claraAncillary";
import type { AncillaryService } from "@shared/ancillaryServices";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Send, Sparkles, AlertCircle, Home, Upload, Loader2, Plus, Mic, Image, FileText, Video, Paperclip, Square } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { motion, AnimatePresence } from "framer-motion";
import { getInventoryUploadKind, INVENTORY_UPLOAD_EXTENSIONS, INVENTORY_UPLOAD_LIMIT_MB } from "@shared/inventoryUpload";
import { claraUnavailableResponse, claraFailureResponse, type PublicClaraConfig } from "@shared/claraAvailability";
import { reviewInventoryItem } from "@shared/reviewInventory";
import { captureInventoryItem } from "@shared/inventoryLoad";
import { z } from "zod";

class ClaraRequestError extends Error {
  constructor(message: string, readonly code: string) { super(message); }
}

interface PresetInventorySet {
  id: string;
  key: string;
  titleEs: string;
  titleEn: string;
  descriptionEs?: string;
  descriptionEn?: string;
  homeSize: string;
  isActive: boolean;
}

interface PresetInventoryItem {
  id: string;
  itemName: string;
  itemNameEs: string;
  roomKey: string;
  categoryKey: string;
  defaultQuantity: number;
}

interface Message {
  id: string;
  role: 'agent' | 'user';
  content: string;
  timestamp: Date;
}

interface InventoryItem {
  id: string;
  name: string;
  room: string;
  category: string;
  quantity: number;
  notes?: string | null;
}

interface EstimatedCost {
  low: number;
  high: number;
  currency: string;
}

interface TruckRecommendation {
  sizeConstraint?: SizeConstraintEvidence;
  totalWeightKg: number;
  recommendedTruck: string;
  truckCount: number;
  includedMovers: number;
  estimatedHours: number;
}

interface InventoryChatProps {
  review?: { quoteId: string; version: number; serviceId?: string };
  onBusyChange?: (busy: boolean) => void;
  ancillarySelection?: ClaraAncillaryState;
  estimatedCurrency?: string;
  onAncillaryChanges?: (changes: ClaraAncillaryChange[], before: ClaraAncillaryState, catalog: AncillaryService[]) => void;
  onComplete: (items: InventoryItem[], estimatedCost?: EstimatedCost) => void;
  onItemsChange?: (items: InventoryItem[]) => void;
  onEstimateChange?: (estimatedCost: EstimatedCost | null, truckRecommendation: TruckRecommendation | null) => void;
  externalItems?: InventoryItem[];
  originCity?: string;
  originCountry?: string;
}

export function InventoryChat({ onComplete, onItemsChange, onEstimateChange, externalItems, originCity, originCountry,
  ancillarySelection = { ids: [], quantities: {} }, estimatedCurrency = "MXN", onAncillaryChanges, review, onBusyChange }: InventoryChatProps) {
  const queryClient = useQueryClient();
  const ancillaryCallback = useRef(onAncillaryChanges);
  ancillaryCallback.current = onAncillaryChanges;
  const { t, i18n } = useTranslation();
  const isSpanish = i18n.language.startsWith("es");
  
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputValue, setInputValue] = useState("");
  const [isTyping, setIsTyping] = useState(false);
  const [internalItems, setInternalItems] = useState<InventoryItem[]>([]);
  const [estimatedCost, setEstimatedCost] = useState<EstimatedCost | null>(null);
  const [truckRecommendation, setTruckRecommendation] = useState<TruckRecommendation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showPresetButtons, setShowPresetButtons] = useState(true);
  const [loadingPreset, setLoadingPreset] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const chatRef = useRef<HTMLDivElement>(null);
  const followingLatest = useRef(true);
  const [chatHeight, setChatHeight] = useState(440);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const documentInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  
  const items = externalItems ?? internalItems;
  const currentSnapshot = useRef("");
  currentSnapshot.current = JSON.stringify({ items, review });
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  useEffect(() => { onBusyChange?.(isTyping); }, [isTyping, onBusyChange]);
  const setItems = externalItems ? () => {} : setInternalItems;

  // Fetch preset inventories
  const { data: presets = [] } = useQuery<PresetInventorySet[]>({
    queryKey: ['preset-inventories'],
    queryFn: async () => {
      const res = await fetch('/api/preset-inventories');
      if (!res.ok) return [];
      return res.json();
    }
  });

  // Readiness polling is metadata-only; no metered LLM requests.
  const { data: config, isLoading: configLoading, isError: configError, refetch: refetchConfig } = useQuery<PublicClaraConfig & { audioAvailable?: boolean }>({
    queryKey: ['clara-config'],
    queryFn: async () => {
      const res = await fetch('/api/clara/config');
      if (!res.ok) throw new Error('Failed to load config');
      return res.json();
    },
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const chatAvailable = !configError && config?.availability === "ready";
  const audioAvailable = chatAvailable && config?.audioAvailable === true;
  const audioUnavailableMessage = configLoading
    ? (isSpanish ? "Comprobando disponibilidad del audio…" : "Checking audio availability…")
    : isSpanish
      ? "El audio no está disponible ahora. Puedes continuar con el inventario manual o importar CSV/Excel."
      : "Audio is unavailable right now. You can continue with the manual inventory or import CSV/Excel.";
  const unavailableMessage = configError
    ? (isSpanish ? "No se pudo verificar la disponibilidad de Clara. Puedes continuar con el inventario manual."
      : "Clara's availability could not be checked. You can continue with the manual inventory.")
    : claraUnavailableResponse(config?.availability === "disabled" ? "disabled" : "not_configured", i18n.language).message;

  // Load preset inventory
  const loadPresetInventory = async (presetKey: string) => {
    setLoadingPreset(true);
    setShowPresetButtons(false);
    
    try {
      const res = await fetch(`/api/preset-inventories/${presetKey}/items`);
      if (!res.ok) throw new Error('Failed to load preset');
      
      const data = await res.json();
      const preset = data.set as PresetInventorySet;
      const presetItems = data.items as PresetInventoryItem[];
      
      // Convert preset items to inventory items
      const newItems: InventoryItem[] = presetItems.map((item, index) => ({
        id: `preset-${presetKey}-${index}-${Date.now()}`,
        name: item.itemName,
        room: item.roomKey,
        category: item.categoryKey,
        quantity: item.defaultQuantity,
      }));
      
      // Add items to inventory
      if (onItemsChange) {
        onItemsChange([...items, ...newItems]);
      } else {
        setItems([...items, ...newItems]);
      }
      
      // Add user message about selection
      const presetTitle = isSpanish ? preset.titleEs : preset.titleEn;
      setMessages(prev => [...prev, {
        id: Date.now().toString(),
        role: 'user',
        content: isSpanish ? `Tengo un ${presetTitle.toLowerCase()}` : `I have a ${presetTitle.toLowerCase()}`,
        timestamp: new Date()
      }]);
      
      // Add agent response
      const itemCount = newItems.reduce((sum, i) => sum + i.quantity, 0);
      setMessages(prev => [...prev, {
        id: (Date.now() + 1).toString(),
        role: 'agent',
        content: isSpanish 
          ? `¡Perfecto! He agregado ${itemCount} artículos típicos para un ${presetTitle.toLowerCase()}. Puedes revisar el inventario a la izquierda y ajustar las cantidades según lo que tengas. ¿Hay algo que quieras agregar o quitar?`
          : `Perfect! I've added ${itemCount} typical items for a ${presetTitle.toLowerCase()}. You can review the inventory on the left and adjust quantities as needed. Is there anything you'd like to add or remove?`,
        timestamp: new Date()
      }]);
      
    } catch (err: any) {
      setError(err.message);
      setShowPresetButtons(true);
    } finally {
      setLoadingPreset(false);
    }
  };

  // Handle file upload
  const handleFileUpload = async (file: File) => {
    if (review) return;
    if (!file) return;
    
    const kind = getInventoryUploadKind(file.name, file.type);
    if (!kind) {
      if (file.type.toLowerCase().startsWith("audio/")) {
        setError(!audioAvailable ? audioUnavailableMessage : (isSpanish
          ? "Formato de audio no compatible. Elige un archivo de audio admitido."
          : "Unsupported audio format. Choose a supported audio file."));
        return;
      }
      setError(isSpanish 
        ? 'Formato no soportado. Use documentos, imágenes, audio o video.'
        : 'Unsupported format. Please use documents, images, audio, or video files.');
      return;
    }
    if (kind === "audio" && !audioAvailable) {
      setError(audioUnavailableMessage);
      return;
    }
    const isSpreadsheet = kind === "document" && /\.(csv|xlsx)$/i.test(file.name);
    if (!chatAvailable && !isSpreadsheet) {
      setError(unavailableMessage);
      return;
    }
    
    // Check file size limits based on type
    const maxSizeMB = INVENTORY_UPLOAD_LIMIT_MB[kind];
    if (file.size > maxSizeMB * 1024 * 1024) {
      setError(isSpanish 
        ? `El archivo es muy grande. Máximo ${maxSizeMB}MB.`
        : `File too large. Maximum ${maxSizeMB}MB.`);
      return;
    }
    
    setIsUploading(true);
    setError(null);
    setShowPresetButtons(false);
    
    // Add uploading message
    setMessages(prev => [...prev, {
      id: Date.now().toString(),
      role: 'user',
      content: isSpanish 
        ? `Subiendo archivo: ${file.name}`
        : `Uploading file: ${file.name}`,
      timestamp: new Date()
    }]);
    
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('language', i18n.language);
      
      const response = await fetch('/api/clara/inventory-upload', {
        method: 'POST',
        credentials: 'include',
        body: formData
      });
      
      const data = await response.json();
      
      if (!response.ok) {
        if (data.code?.startsWith("QUOTE_BUDGET_") || data.code === "FILE_TOO_LARGE")
          throw new ClaraRequestError(quoteRecoveryMessage(quoteRecoveryKind(data.code), isSpanish,
            window.location.pathname.startsWith("/admin")), data.code);
        throw new Error(data.message || 'Upload failed');
      }
      
      if (data.items && data.items.length > 0) {
        // Immediately add items to inventory
        const newItems = data.items.map((item: InventoryItem, index: number) => ({
          ...captureInventoryItem(item),
          id: `upload-${Date.now()}-${index}`
        }));
        
        if (onItemsChange) {
          onItemsChange([...items, ...newItems]);
        } else {
          setItems([...items, ...newItems]);
        }
        
        // Build itemized list for display
        const itemsList = newItems.map((item: InventoryItem) => 
          `${item.quantity}× ${item.name}`
        ).join(', ');
        
        const totalQuantity = newItems.reduce((sum: number, i: InventoryItem) => sum + (i.quantity || 1), 0);
        setMessages(prev => [...prev, {
          id: (Date.now() + 1).toString(),
          role: 'agent',
          content: isSpanish 
            ? `Listo. Encontré ${totalQuantity} artículos en "${file.name}":\n\n${itemsList}\n\nPuedes revisar y ajustar las cantidades en el panel de inventario. ¿Hay algo más que quieras agregar?`
            : `Done. Found ${totalQuantity} items in "${file.name}":\n\n${itemsList}\n\nYou can review and adjust quantities in the inventory panel. Is there anything else you'd like to add?`,
          timestamp: new Date()
        }]);
      } else {
        setMessages(prev => [...prev, {
          id: (Date.now() + 1).toString(),
          role: 'agent',
          content: isSpanish 
            ? `No pude identificar artículos de mudanza en el archivo. ¿Podrías decirme qué artículos contiene?`
            : `I couldn't identify moving items in the file. Could you tell me what items it contains?`,
          timestamp: new Date()
        }]);
      }
    } catch (err: any) {
      setError(err.message);
      setMessages(prev => [...prev, {
        id: (Date.now() + 1).toString(),
        role: 'agent',
        content: err instanceof ClaraRequestError ? err.message : isSpanish
          ? "No pudimos procesar el archivo. Tu inventario no cambió. Intenta más tarde."
          : "We couldn't process this file. Your inventory is unchanged. Please try again later.",
        timestamp: new Date()
      }]);
    } finally {
      setIsUploading(false);
    }
  };
  
  // Drag and drop handlers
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
    const file = e.dataTransfer.files[0];
    if (file) {
      handleFileUpload(file);
    }
  };
  
  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      handleFileUpload(file);
    }
    // Reset input so same file can be uploaded again
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (imageInputRef.current) imageInputRef.current.value = '';
    if (documentInputRef.current) documentInputRef.current.value = '';
    if (videoInputRef.current) videoInputRef.current.value = '';
    if (audioInputRef.current) audioInputRef.current.value = '';
    setShowAttachMenu(false);
  };

  const startRecording = async () => {
    if (!audioAvailable) {
      setError(audioUnavailableMessage);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      let mediaRecorder: MediaRecorder;
      try {
        const preferredType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']
          .find(type => MediaRecorder.isTypeSupported(type));
        mediaRecorder = preferredType
          ? new MediaRecorder(stream, { mimeType: preferredType })
          : new MediaRecorder(stream);
      } catch (error) {
        stream.getTracks().forEach(track => track.stop());
        throw error;
      }
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = async () => {
        const mimeType = mediaRecorder.mimeType || audioChunksRef.current[0]?.type || 'audio/webm';
        const audioBlob = new Blob(audioChunksRef.current, { type: mimeType });
        stream.getTracks().forEach(track => track.stop());
        
        const extension = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : 'webm';
        const audioFile = new File([audioBlob], `recording-${Date.now()}.${extension}`, { type: mimeType });
        handleFileUpload(audioFile);
      };

      mediaRecorder.start();
      setIsRecording(true);
    } catch (err) {
      console.error('Failed to start recording:', err);
      setError(isSpanish 
        ? 'No se pudo acceder al micrófono. Por favor permite el acceso.' 
        : 'Could not access microphone. Please allow access.');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    }
  };

  useEffect(() => () => {
    const recorder = mediaRecorderRef.current;
    if (recorder) {
      recorder.onstop = null;
      if (recorder.state !== 'inactive') recorder.stop();
      recorder.stream.getTracks().forEach(track => track.stop());
    }
  }, []);

  // Initialize with greeting
  useEffect(() => {
    if (config && messages.length === 0) {
      const greeting = config.availability === "ready"
        ? (isSpanish ? config.greetingEs : config.greeting)
        : claraUnavailableResponse(config.availability, i18n.language).message;
      const presetPrompt = isSpanish 
        ? "\n\n¿Qué tamaño tiene tu hogar? Selecciona una opción para comenzar con un inventario sugerido:"
        : "\n\nWhat size is your home? Select an option to start with a suggested inventory:";
      setMessages([{
        id: '1',
        role: 'agent',
        content: review
          ? (isSpanish ? "Continuemos con el inventario de esta cotización. Los cambios se guardan al elegir Guardar inventario; el rango solo cambia al recalcular." : "Let's continue this quote's inventory. Choose Save inventory to persist edits; the range changes only when explicitly recalculated.")
          : (greeting || t('quote.chat.intro')) + (presets.length > 0 ? presetPrompt : ''),
        timestamp: new Date()
      }]);
    }
  }, [config, isSpanish, messages.length, t, presets.length]);

  // Follow new replies only while the reader is at the latest message.
  // Reflow/resize must not pull someone away from older history.
  const scrollToBottom = useCallback(() => {
    if (scrollRef.current && followingLatest.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, isTyping, scrollToBottom]);

  useEffect(() => {
    const root = chatRef.current;
    if (!root) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const transcript = scrollRef.current;
        if (!transcript) return;
        const chrome = Array.from(root.children).filter(child => child !== transcript)
          .reduce((height, child) => height + child.getBoundingClientRect().height, 2);
        const footer = root.closest("form")?.querySelector('[data-testid="quote-wizard-footer"]');
        const footerHeight = footer?.getBoundingClientRect().height || 72;
        // Document position avoids changing height as the user scrolls the page.
        // On short screens the document scrolls instead of clipping the composer.
        const top = root.getBoundingClientRect().top + window.scrollY;
        const available = window.innerHeight - top - footerHeight - 24;
        setChatHeight(Math.ceil(Math.max(chrome + 240, Math.min(720, available))));
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    if (root.parentElement) observer.observe(root.parentElement);
    for (const child of Array.from(root.children)) if (child !== scrollRef.current) observer.observe(child);
    window.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("resize", measure);
    measure();
    return () => {
      cancelAnimationFrame(frame); observer.disconnect();
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
    };
  }, [error, configLoading, chatAvailable, audioAvailable]);

  // Notify parent of items change
  useEffect(() => {
    if (onItemsChange && !externalItems) {
      onItemsChange(items);
    }
  }, [items, onItemsChange]);

  // Notify parent of estimate changes
  useEffect(() => {
    if (onEstimateChange) {
      onEstimateChange(estimatedCost, truckRecommendation);
    }
  }, [estimatedCost, truckRecommendation, onEstimateChange]);

  const handleSendMessage = async () => {
    if (!inputValue.trim() || isTyping || !chatAvailable) return;
    const submittedMessage = inputValue.trim();
    const submittedSnapshot = currentSnapshot.current;
    const before = ancillarySelection;
    followingLatest.current = true;

    const userMessage: Message = {
      id: Date.now().toString(),
      role: 'user',
      content: submittedMessage,
      timestamp: new Date()
    };

    setMessages(prev => [...prev, userMessage]);
    setInputValue("");
    setIsTyping(true);
    setError(null);

    try {
      const response = await fetch(review?.serviceId
        ? `/api/admin/services/${encodeURIComponent(review.serviceId)}/inventory/chat`
        : review ? `/api/admin/quotes/${review.quoteId}/review-inventory/chat` : '/api/clara/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(review ? {
          ...(review.serviceId ? { expectedPreparationVersion: review.version } : { expectedReviewVersion: review.version }),
          message: submittedMessage,
          conversationHistory: messages.map(({ role, content }) => ({ role, content })),
          inventory: items, language: i18n.language,
        } : {
          message: submittedMessage,
          conversationHistory: messages,
          inventory: items,
          language: i18n.language,
          originCity,
          originCountry,
          ancillarySelection: before,
          estimatedCurrency,
        })
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        if (errorData.code?.startsWith("QUOTE_BUDGET_"))
          throw new ClaraRequestError(quoteRecoveryMessage(quoteRecoveryKind(errorData.code), isSpanish,
            window.location.pathname.startsWith("/admin")), errorData.code);
        if (errorData.code === "AI_NOT_CONFIGURED" || errorData.code === "AI_DISABLED") {
          const message = claraUnavailableResponse(
            errorData.code === "AI_DISABLED" ? "disabled" : "not_configured", i18n.language
          ).message;
          void refetchConfig();
          throw new ClaraRequestError(message, errorData.code);
        }
        const failure = new Error();
        failure.name = response.status === 422 ? "SafetyRefusalError"
          : response.status === 502 ? "AiProviderError" : "Error";
        const safeResponse = claraFailureResponse(failure, i18n.language);
        throw new ClaraRequestError(safeResponse.body.message, safeResponse.body.code);
      }

      const data = await response.json();
      if (!mounted.current) return;
      if (review) {
        if (submittedSnapshot !== currentSnapshot.current)
          throw new Error("Inventory changed while Clara was responding. Retry with the current inventory.");
        const next = z.array(reviewInventoryItem).parse(data.reviewItems);
        if (typeof data.response !== "string" || !data.response.trim()) throw new Error("Incomplete Clara response");
        if (JSON.stringify(next) !== JSON.stringify(items)) onItemsChange?.(next);
        setMessages(prev => [...prev, { id: crypto.randomUUID(), role: "agent", content: data.response, timestamp: new Date() }]);
        return;
      }
      const changes = claraAncillaryChangesInput.parse(data.ancillaryChanges ?? []);
      ancillaryCallback.current?.(changes, before, data.ancillaryCatalog?.services || []);
      void queryClient.invalidateQueries({ queryKey: ["/api/addons"] });

      // Add agent response
      setMessages(prev => [...prev, {
        id: (Date.now() + 1).toString(),
        role: 'agent',
        content: data.response,
        timestamp: new Date()
      }]);

      // Compute final items array: process removals first, then additions
      let finalItems = items;
      
      // Handle item removals
      if (data.removeItems) {
        if (data.removeItems === 'all') {
          // Clear entire inventory
          finalItems = [];
        } else if (Array.isArray(data.removeItems) && data.removeItems.length > 0) {
          // Remove specific items by name (case-insensitive)
          const namesToRemove = data.removeItems.map((item: any) => 
            (item.name || '').toLowerCase()
          );
          finalItems = finalItems.filter((item: any) => 
            !namesToRemove.includes((item.name || '').toLowerCase())
          );
        }
      }
      
      // Handle item additions
      if (data.newItems && data.newItems.length > 0) {
        const newItems = data.newItems.map((item: any, index: number) => ({
          ...captureInventoryItem(item),
          id: `${Date.now()}-${index}`
        }));
        finalItems = [...finalItems, ...newItems];
      }
      
      // Update items if there were any changes
      if (data.removeItems || (data.newItems && data.newItems.length > 0)) {
        if (onItemsChange) {
          onItemsChange(finalItems);
        } else {
          setItems(finalItems);
        }
      }

      // Update cost estimate if provided
      const finalCost = data.estimatedCost || undefined;
      setEstimatedCost(data.estimatedCost || null);
      setTruckRecommendation(data.truckRecommendation || null);
      if (data.estimateUnavailable) setError(data.estimateUnavailable.message);

      // Check if inventory is complete - use computed finalItems, not stale state
      if (data.isComplete) {
        onComplete(finalItems, finalCost);
      }

    } catch (err: any) {
      if (!mounted.current) return;
      setError(err instanceof ClaraRequestError ? err.message
        : claraFailureResponse(err, i18n.language).body.message);
      // Failed submissions are not assistant responses or successful conversation
      // history. Restore the user's text and leave inventory/estimates unchanged.
      setMessages(prev => prev.filter(message => message.id !== userMessage.id));
      setInputValue(submittedMessage);
    } finally {
      setIsTyping(false);
    }
  };

  return (
    <div ref={chatRef} style={{ height: chatHeight }} data-testid="inventory-chat" className="inventory-chat flex min-w-0 flex-col bg-white rounded-xl border shadow-sm overflow-hidden">
      <div className="shrink-0 px-3 py-2 border-b bg-slate-50 flex items-center">
        <div className="flex items-center gap-3">
          <div className="relative">
            <Avatar className="h-10 w-10 border-2 border-white shadow-sm">
              <AvatarImage src="/logo-icon.png" className="bg-white p-1" />
              <AvatarFallback>RB</AvatarFallback>
            </Avatar>
            <span className={`absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-white ${
              configLoading ? "bg-slate-400" : chatAvailable ? "bg-blue-500" : "bg-amber-500"
            }`} aria-hidden="true"></span>
          </div>
          <div>
            <h3 className="font-bold text-slate-900">{config?.name || 'Clara'}</h3>
            <p className="text-xs text-slate-500 flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-primary" /> 
              {configLoading ? (isSpanish ? "Verificando disponibilidad…" : "Checking availability…")
                : chatAvailable ? (isSpanish ? "IA configurada" : "AI configured")
                  : (isSpanish ? "IA no disponible" : "AI unavailable")}
            </p>
          </div>
        </div>
      </div>

      {!configLoading && !chatAvailable && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
          role="status" data-testid="clara-unavailable">
          <p>{unavailableMessage}</p>
          <button type="button" onClick={() => { void refetchConfig(); }}
            className="mt-1 underline underline-offset-2" data-testid="button-recheck-clara">
            {isSpanish ? "Volver a comprobar" : "Check again"}
          </button>
        </div>
      )}

      <div 
        ref={scrollRef}
        data-testid="clara-transcript"
        role="region"
        aria-label={isSpanish ? "Conversación con Clara" : "Conversation with Clara"}
        tabIndex={0}
        onScroll={() => {
          const el = scrollRef.current;
          if (el) followingLatest.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        className={`min-h-[240px] flex-1 p-3 overflow-y-auto overscroll-contain relative ${isDragging ? 'bg-primary/5' : ''}`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {isDragging && (
          <div className="absolute inset-0 flex items-center justify-center bg-primary/10 border-2 border-dashed border-primary rounded-lg z-10">
            <div className="text-center">
              <Upload className="w-10 h-10 text-primary mx-auto mb-2" />
              <p className="text-primary font-medium">
                {isSpanish ? 'Suelta tu archivo aquí' : 'Drop your file here'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {isSpanish ? 'Documentos, imágenes, audio o video' : 'Documents, images, audio, or video'}
              </p>
            </div>
          </div>
        )}
        <div className="space-y-4">
          {messages.map((msg) => (
            <motion.div
              key={msg.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              onAnimationComplete={scrollToBottom}
              className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`min-w-0 max-w-[95%] whitespace-pre-wrap [overflow-wrap:anywhere] px-3 py-2 rounded-2xl text-sm leading-relaxed ${
                  msg.role === 'user'
                    ? 'bg-primary text-white rounded-br-none'
                    : 'bg-slate-100 text-slate-800 rounded-bl-none'
                }`}
              >
                {msg.content}
              </div>
            </motion.div>
          ))}
          {isTyping && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex justify-start">
              <div className="bg-slate-100 px-4 py-3 rounded-2xl rounded-bl-none flex gap-1">
                <span className="w-2 h-2 bg-slate-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }}></span>
                <span className="w-2 h-2 bg-slate-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }}></span>
                <span className="w-2 h-2 bg-slate-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }}></span>
              </div>
            </motion.div>
          )}
          
          {!review && showPresetButtons && presets.length > 0 && !loadingPreset && (
            <details className="clara-presets mt-3">
              <summary className="cursor-pointer py-2 text-sm font-medium text-primary">
                {isSpanish ? "Inventarios sugeridos" : "Suggested inventories"} ({presets.length})
              </summary>
              <div className="clara-preset-options" aria-label={isSpanish ? "Tamaño del hogar" : "Home size"}>
              {presets.map((preset) => (
                <Button
                  key={preset.key}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => loadPresetInventory(preset.key)}
                  className="min-h-11 h-auto whitespace-normal rounded-xl border-[#FF6C00] text-[#24152E] hover:bg-[#FF6C00] hover:text-[#24152E] transition-colors"
                  data-testid={`btn-preset-${preset.key}`}
                >
                  <Home className="w-3.5 h-3.5 mr-1.5" />
                  {isSpanish ? preset.titleEs : preset.titleEn}
                </Button>
              ))}
              </div>
            </details>
          )}
          
          {loadingPreset && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex justify-center py-2">
              <div className="flex items-center gap-2 text-sm text-slate-500">
                <div className="w-4 h-4 border-2 border-[#FF6C00] border-t-transparent rounded-full animate-spin" />
                {isSpanish ? "Cargando inventario..." : "Loading inventory..."}
              </div>
            </motion.div>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" data-testid="clara-chat-error" className="px-4 py-2 bg-destructive/10 border-t border-destructive/20 flex items-center gap-2 text-destructive text-sm">
          <AlertCircle className="h-4 w-4" />
          {error}
        </div>
      )}

      <div className="shrink-0 p-3 border-t bg-white">
        {!review && !audioAvailable && (
          <p className="mb-2 px-2 text-xs text-amber-800" role="status" data-testid="audio-unavailable">
            {audioUnavailableMessage}
          </p>
        )}
        <div className="clara-composer gap-2 bg-slate-100 rounded-xl p-2">
          <Popover open={showAttachMenu} onOpenChange={setShowAttachMenu}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={!!review || isUploading}
                className="h-12 w-12 rounded-full text-slate-500 hover:text-slate-700 hover:bg-slate-200"
                data-testid="button-attach-menu"
                aria-label={isSpanish ? 'Adjuntar archivo' : 'Attach file'}
                title={isSpanish ? 'Adjuntar archivo' : 'Attach file'}
              >
                {isUploading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-48 p-2" align="start" side="top">
              <div className="flex flex-col gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  className="justify-start gap-2 min-h-12"
                  onClick={() => imageInputRef.current?.click()}
                  data-testid="button-upload-image"
                >
                  <Image className="w-4 h-4 text-green-600" />
                  <span>{isSpanish ? 'Foto' : 'Photo'}</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="justify-start gap-2 min-h-12"
                  onClick={() => documentInputRef.current?.click()}
                  data-testid="button-upload-document"
                >
                  <FileText className="w-4 h-4 text-blue-600" />
                  <span>{isSpanish ? 'Documento' : 'Document'}</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="justify-start gap-2 min-h-12"
                  onClick={() => videoInputRef.current?.click()}
                  data-testid="button-upload-video"
                >
                  <Video className="w-4 h-4 text-purple-600" />
                  <span>{isSpanish ? 'Video' : 'Video'}</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="justify-start gap-2 min-h-12"
                  onClick={() => audioInputRef.current?.click()}
                  disabled={!audioAvailable || isUploading}
                  data-testid="button-upload-audio"
                  title={!audioAvailable ? audioUnavailableMessage : undefined}
                >
                  <Mic className="w-4 h-4 text-slate-600" />
                  <span>{isSpanish ? 'Nota de voz' : 'Voice note'}</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="justify-start gap-2 min-h-12"
                  onClick={() => fileInputRef.current?.click()}
                  data-testid="button-upload-file"
                >
                  <Paperclip className="w-4 h-4 text-slate-600" />
                  <span>{isSpanish ? 'Otro archivo' : 'Other file'}</span>
                </Button>
              </div>
            </PopoverContent>
          </Popover>
          
          <input
            ref={imageInputRef}
            type="file"
            accept=".jpg,.jpeg,.png,.webp,.gif,.heic"
            onChange={handleFileInputChange}
            className="hidden"
            data-testid="input-image-upload"
          />
          <input
            ref={documentInputRef}
            type="file"
            accept=".pdf,.csv,.xlsx,.docx,.txt"
            onChange={handleFileInputChange}
            className="hidden"
            data-testid="input-document-upload"
          />
          <input
            ref={videoInputRef}
            type="file"
            accept={INVENTORY_UPLOAD_EXTENSIONS.video.join(',')}
            onChange={handleFileInputChange}
            className="hidden"
            data-testid="input-video-upload"
          />
          <input
            ref={audioInputRef}
            type="file"
            accept={INVENTORY_UPLOAD_EXTENSIONS.audio.join(',')}
            onChange={handleFileInputChange}
            className="hidden"
            data-testid="input-audio-upload"
          />
          <input
            ref={fileInputRef}
            type="file"
            accept={Object.values(INVENTORY_UPLOAD_EXTENSIONS).flat().join(',')}
            onChange={handleFileInputChange}
            className="hidden"
            data-testid="input-file-upload"
          />
          
          <Textarea
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleSendMessage();
              }
            }}
            placeholder={!chatAvailable ? (isSpanish ? "Clara no está disponible" : "Clara is unavailable")
              : isSpanish ? "Describe tus muebles y artículos..." : "Describe your furniture and items..."}
            rows={2}
            aria-label={isSpanish ? "Mensaje para Clara" : "Message to Clara"}
            className="clara-composer-input min-w-0 w-full min-h-20 max-h-40 resize-y bg-white px-3 py-2 text-base"
            disabled={isTyping || isRecording || !chatAvailable}
            data-testid="input-chat-message"
          />
          
          <Button
            type="button"
            onClick={isRecording ? stopRecording : startRecording}
            size="icon"
            variant="ghost"
            className={`h-12 w-12 rounded-full ${isRecording ? 'bg-destructive hover:bg-destructive/90 text-destructive-foreground animate-pulse' : 'text-slate-500 hover:text-slate-700 hover:bg-slate-200'}`}
            disabled={!!review || isTyping || isUploading || (!audioAvailable && !isRecording)}
            data-testid="button-microphone"
            aria-label={isRecording ? (isSpanish ? "Detener grabación" : "Stop recording") : (isSpanish ? "Grabar nota de voz" : "Record voice note")}
            title={isRecording 
              ? (isSpanish ? 'Detener grabación' : 'Stop recording')
              : audioAvailable
                ? (isSpanish ? 'Grabar nota de voz' : 'Record voice note')
                : audioUnavailableMessage}
          >
            {isRecording ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </Button>
          
          <Button 
            type="button"
            onClick={handleSendMessage}
            size="icon" 
            className="h-12 w-12 rounded-full bg-primary hover:bg-primary/90"
            disabled={!inputValue.trim() || isTyping || isRecording || !chatAvailable}
            data-testid="button-send-message"
            aria-label={isSpanish ? "Enviar mensaje" : "Send message"}
          >
            <Send className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <PreliminaryEstimateNotice evidence={truckRecommendation?.sizeConstraint} lang={isSpanish ? "es" : "en"} />
    </div>
  );
}
