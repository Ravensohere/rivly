import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useRiva } from '@/hooks/useRiva';
import { LearningPathSheet } from '@/components/learning/LearningPathSheet';
import { ShoppingListSheet } from '@/components/riva/ShoppingListSheet';
import { useShoppingList } from '@/hooks/useShoppingList';

/**
 * No longer the voice entry point or the "Riva is listening" surface - both now live in
 * FloatingNav's Riva pill (trigger) and RivaCommandBar (transcript/listening UI), everywhere,
 * replacing this component's own floating button and transcript bubble (which only ever showed
 * outside /app, using the old LivingOrb visual - see MERGE_LOG.md). What's real here and kept:
 * weather/news result cards, the YouTube overlay, and the learning-path/shopping-list sheets -
 * none of that is duplicated anywhere else.
 */
export function RivaMic() {
  const {
      isProcessing,
      rivaResponse,
      startListening,
      isListening,
      learningPathIdToShow,
      clearLearningPathToShow,
      shoppingListOpen,
      setShoppingListOpen,
  } = useRiva();

  const { items: shoppingItems, toggleItem, removeItem, clearChecked } = useShoppingList();

  const [videoData, setVideoData] = useState<{ videoId: string; title: string } | null>(null);
  const [toolResultCard, setToolResultCard] = useState<{ message: string; action: string } | null>(null);

  // Surface a video/weather/news result when Riva's response carries one.
  useEffect(() => {
    if (!rivaResponse) return;
    const responseAny = rivaResponse as any;
    if (responseAny.action === 'online_response' && responseAny.data?.original_action === 'search_youtube' && responseAny.data?.tool_data?.videoId) {
      setVideoData({
        videoId: responseAny.data.tool_data.videoId,
        title: responseAny.data.tool_data.title,
      });
    }
    if ((responseAny.data?.original_action === 'get_weather' || responseAny.data?.original_action === 'get_news') && responseAny.message) {
      setToolResultCard({ message: responseAny.message, action: responseAny.data.original_action });
      const timer = setTimeout(() => setToolResultCard(null), 8000);
      return () => clearTimeout(timer);
    }
    setToolResultCard(null);
  }, [rivaResponse]);

  // Global trigger for voice commands (from OS Shortcuts/Intents)
  useEffect(() => {
    const handleTrigger = () => {
      console.log('[RivaMic] Shortcut trigger received');
      if (!isListening && !isProcessing) {
         startListening();
      }
    };
    window.addEventListener('trigger-riva-mic', handleTrigger);
    return () => window.removeEventListener('trigger-riva-mic', handleTrigger);
  }, [isListening, isProcessing, startListening]);

  return (
    <>
      {/* Weather / News result card */}
      <AnimatePresence>
        {toolResultCard && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="fixed bottom-24 z-[999] max-w-md mx-auto"
            style={{
              left: 'max(1rem, env(safe-area-inset-left, 0px))',
              right: 'max(1rem, env(safe-area-inset-right, 0px))',
            }}
          >
            <div className="rounded-xl bg-card border border-border shadow-lg p-4 flex justify-between items-start gap-2">
              <p className="text-sm text-foreground flex-1">{toolResultCard.message}</p>
              <button
                type="button"
                onClick={() => setToolResultCard(null)}
                className="text-muted-foreground hover:text-foreground p-1 rounded"
              >
                ✕
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* YouTube Video Player Overlay */}
      <AnimatePresence>
        {videoData && (
            <motion.div
                initial={{ opacity: 0, y: 50, scale: 0.9 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 50, scale: 0.9 }}
                className="fixed bottom-24 z-[1000] bg-black rounded-xl shadow-2xl overflow-hidden border border-white/20"
                style={{
                  width: 'min(90vw, 28rem)',
                  right: 'max(1rem, env(safe-area-inset-right, 0px))',
                }}
                drag
                dragConstraints={{ left: 0, right: 0, top: 0, bottom: 500 }}
            >
                <div className="relative pt-[56.25%] bg-black">
                    <iframe 
                        className="absolute top-0 left-0 w-full h-full"
                        src={`https://www.youtube.com/embed/${videoData.videoId}?autoplay=1`} 
                        title="YouTube video player" 
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" 
                        allowFullScreen
                    ></iframe>
                </div>
                <div className="p-3 bg-zinc-900 flex justify-between items-center">
                    <p className="text-xs text-white truncate flex-1 mr-2">{videoData.title}</p>
                    <button 
                        onClick={() => setVideoData(null)}
                        className="p-1 hover:bg-white/10 rounded-full text-zinc-400 hover:text-white transition-colors"
                    >
                        ✕
                    </button>
                </div>
            </motion.div>
        )}
      </AnimatePresence>

      <LearningPathSheet
        pathId={learningPathIdToShow}
        onClose={clearLearningPathToShow}
      />

      <ShoppingListSheet
        open={!!shoppingListOpen}
        onClose={() => setShoppingListOpen(false)}
        items={shoppingItems}
        onToggle={toggleItem}
        onRemove={removeItem}
        onClearChecked={clearChecked}
      />
    </>
  );
}
