'use client';

import React, { useState, useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { generatePdfThumbnails, PageThumbnail } from '@/lib/pdf-loader';
import { FileText, Loader2, Check } from 'lucide-react';

interface PdfPagePickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  pdfData: ArrayBuffer | null;
  currentPage: number;
  onSelectPage: (pageNumber: number) => void;
}

export function PdfPagePickerModal({
  isOpen,
  onClose,
  pdfData,
  currentPage,
  onSelectPage,
}: PdfPagePickerModalProps) {
  const [thumbnails, setThumbnails] = useState<PageThumbnail[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedPage, setSelectedPage] = useState(currentPage);

  useEffect(() => {
    if (isOpen) {
      setSelectedPage(currentPage);
    }
  }, [isOpen, currentPage, pdfData]);

  useEffect(() => {
    let cancelled = false;
    if (isOpen && pdfData) {
      setLoading(true);
      generatePdfThumbnails(pdfData, 50)
        .then((thumbs) => {
          if (cancelled) return;
          setThumbnails(thumbs);
          if (thumbs.length > 0 && !thumbs.some((t) => t.pageNumber === currentPage)) {
            setSelectedPage(thumbs[0].pageNumber);
          }
          setLoading(false);
        })
        .catch((err) => {
          if (cancelled) return;
          console.error('Error rendering PDF thumbnails:', err);
          setLoading(false);
        });
    } else {
      setThumbnails([]);
      setLoading(false);
    }
    return () => {
      cancelled = true;
    };
  }, [isOpen, pdfData, currentPage]);

  const handleConfirm = () => {
    onSelectPage(selectedPage);
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col p-6">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold flex items-center gap-2">
            <FileText className="w-5 h-5 text-blue-600" />
            Select Floor Plan Sheet / Page
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Architectural drawings typically contain multiple sheets. Select the sheet corresponding to this elevation level.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto min-h-[300px] p-2">
          {loading ? (
            <div className="flex flex-col items-center justify-center h-64 gap-3 text-muted-foreground">
              <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
              <p className="text-sm">Rendering PDF sheet previews...</p>
            </div>
          ) : thumbnails.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-64 text-muted-foreground">
              <p className="text-sm">No pages could be extracted from this PDF document.</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
              {thumbnails.map((thumb) => {
                const isSelected = selectedPage === thumb.pageNumber;
                return (
                  <div
                    key={thumb.pageNumber}
                    onClick={() => setSelectedPage(thumb.pageNumber)}
                    className={`group relative flex flex-col items-center p-2 rounded-lg border-2 cursor-pointer transition-all duration-150 ${
                      isSelected
                        ? 'border-blue-600 bg-blue-50/60 shadow-md ring-2 ring-blue-500/30'
                        : 'border-slate-200 hover:border-slate-400 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="w-full h-36 bg-slate-100 rounded flex items-center justify-center overflow-hidden border border-slate-200">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={thumb.dataUrl}
                        alt={`Sheet Page ${thumb.pageNumber}`}
                        className="object-contain max-h-full max-w-full"
                      />
                    </div>
                    <div className="mt-2 flex items-center justify-between w-full px-1">
                      <span className="text-xs font-semibold text-slate-700">
                        Page {thumb.pageNumber}
                      </span>
                      {isSelected && (
                        <div className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-xs">
                          <Check className="w-3.5 h-3.5" />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <DialogFooter className="mt-4 pt-3 border-t border-slate-200 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} size="sm">
            Cancel
          </Button>
          <Button
            onClick={handleConfirm}
            size="sm"
            className="bg-blue-600 hover:bg-blue-700 text-white"
            disabled={loading || thumbnails.length === 0}
          >
            Apply Page {selectedPage}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
