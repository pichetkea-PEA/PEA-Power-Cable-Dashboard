import React, { useMemo, useState, useRef, useEffect } from 'react';
import { Search, Check, AlertCircle, ChevronDown } from 'lucide-react';
import {
  SAP_BRAND_LIST,
  getSapModelsForBrand,
  resolveSapBrand,
  resolveSapModelForBrand,
  SAP_DEFAULT_MODEL_THAI
} from '../utils/sapBrandModelLibrary';

interface SapBrandModelPickerProps {
  brand: string;
  model: string;
  onBrandChange: (newBrand: string, autoModel?: string) => void;
  onModelChange: (newModel: string) => void;
  disabled?: boolean;
  compact?: boolean;
  brandLabel?: string;
  modelLabel?: string;
  brandError?: string;
  modelError?: string;
}

export const SapBrandModelPicker: React.FC<SapBrandModelPickerProps> = ({
  brand,
  model,
  onBrandChange,
  onModelChange,
  disabled = false,
  compact = false,
  brandLabel = 'Product Brand (SAP Library)',
  modelLabel = 'Model (SAP Library)',
  brandError,
  modelError
}) => {
  const [brandOpen, setBrandOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [brandQuery, setBrandQuery] = useState('');
  const [modelQuery, setModelQuery] = useState('');

  const brandBoxRef = useRef<HTMLDivElement>(null);
  const modelBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (brandBoxRef.current && !brandBoxRef.current.contains(e.target as Node)) {
        setBrandOpen(false);
      }
      if (modelBoxRef.current && !modelBoxRef.current.contains(e.target as Node)) {
        setModelOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const canonicalBrand = useMemo(() => resolveSapBrand(brand), [brand]);
  const availableModels = useMemo(() => getSapModelsForBrand(canonicalBrand || brand), [canonicalBrand, brand]);
  const canonicalModel = useMemo(
    () => resolveSapModelForBrand(canonicalBrand || brand, model),
    [canonicalBrand, brand, model]
  );

  const filteredBrands = useMemo(() => {
    const q = brandQuery.trim().toLowerCase();
    if (!q) return SAP_BRAND_LIST.slice(0, 80);
    return SAP_BRAND_LIST.filter((b) => b.toLowerCase().includes(q)).slice(0, 80);
  }, [brandQuery]);

  const filteredModels = useMemo(() => {
    const q = modelQuery.trim().toLowerCase();
    if (!q) return availableModels;
    return availableModels.filter((m) => m.toLowerCase().includes(q));
  }, [availableModels, modelQuery]);

  const handleSelectBrand = (selectedBrand: string) => {
    const models = getSapModelsForBrand(selectedBrand);
    const currentValid = resolveSapModelForBrand(selectedBrand, model);
    const nextModel =
      currentValid ||
      (models.includes(SAP_DEFAULT_MODEL_THAI) ? SAP_DEFAULT_MODEL_THAI : models[0] || '');
    onBrandChange(selectedBrand, nextModel);
    setBrandOpen(false);
    setBrandQuery('');
  };

  const handleSelectModel = (selectedModel: string) => {
    onModelChange(selectedModel);
    setModelOpen(false);
    setModelQuery('');
  };

  const brandValid = Boolean(canonicalBrand);
  const modelValid = Boolean(canonicalModel);

  const labelCls = compact
    ? 'text-[9px] font-bold uppercase tracking-wider text-teal-800 block mb-0.5'
    : 'text-[10px] font-bold uppercase tracking-wider text-teal-800 block mb-1';

  const triggerBase = compact
    ? 'w-full flex items-center justify-between gap-1.5 rounded-md border px-2 py-1 text-[11px] text-left transition-colors'
    : 'w-full flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs text-left transition-colors';

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
      {/* SAP Brand Picker */}
      <div className="relative" ref={brandBoxRef}>
        <label className={labelCls}>
          {brandLabel} <span className="text-red-500">*</span>
        </label>
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            if (!disabled) {
              setBrandOpen((v) => !v);
              setModelOpen(false);
            }
          }}
          className={`${triggerBase} ${
            disabled
              ? 'bg-slate-100 border-slate-200 text-slate-600 cursor-not-allowed'
              : brandError || (!brandValid && brand)
              ? 'bg-red-50 border-red-400 text-red-900 hover:border-red-500'
              : brandValid
              ? 'bg-white border-teal-300 text-slate-900 hover:border-teal-500'
              : 'bg-white border-slate-300 text-slate-700 hover:border-teal-500'
          }`}
        >
          <span className="truncate font-mono font-semibold">
            {brand || '-- Select SAP Brand (538) --'}
          </span>
          <span className="flex items-center gap-1 shrink-0">
            {brandValid && <Check className="w-3.5 h-3.5 text-emerald-600" />}
            {!brandValid && (brand || brandError) && <AlertCircle className="w-3.5 h-3.5 text-red-500" />}
            {!disabled && <ChevronDown className="w-3.5 h-3.5 text-slate-400" />}
          </span>
        </button>

        {brandError && !brandValid && (
          <p className="text-[10px] text-red-600 font-medium mt-0.5 leading-tight">{brandError}</p>
        )}

        {brandOpen && !disabled && (
          <div className="absolute z-50 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden">
            <div className="p-1.5 border-b border-slate-100 flex items-center gap-1.5 bg-slate-50">
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input
                type="text"
                autoFocus
                value={brandQuery}
                onChange={(e) => setBrandQuery(e.target.value)}
                placeholder="Search 538 SAP brands..."
                className="w-full text-xs bg-transparent focus:outline-none text-slate-800"
              />
            </div>
            <div className="max-h-52 overflow-y-auto divide-y divide-slate-50">
              {filteredBrands.length === 0 ? (
                <div className="px-3 py-3 text-[11px] text-slate-400 text-center">
                  No SAP brand matching "{brandQuery}"
                </div>
              ) : (
                filteredBrands.map((b) => {
                  const active = canonicalBrand === b;
                  return (
                    <button
                      key={b}
                      type="button"
                      onClick={() => handleSelectBrand(b)}
                      className={`w-full px-2.5 py-1.5 text-left text-xs font-mono flex items-center justify-between hover:bg-teal-50 ${
                        active ? 'bg-teal-50 text-teal-900 font-bold' : 'text-slate-700'
                      }`}
                    >
                      <span className="truncate">{b}</span>
                      <span className="text-[10px] text-slate-400 ml-2 shrink-0">
                        {getSapModelsForBrand(b).length}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* SAP Model Picker (Cascading from Brand) */}
      <div className="relative" ref={modelBoxRef}>
        <label className={labelCls}>
          {modelLabel} <span className="text-red-500">*</span>
        </label>
        <button
          type="button"
          disabled={disabled || !brandValid}
          onClick={() => {
            if (!disabled && brandValid) {
              setModelOpen((v) => !v);
              setBrandOpen(false);
            }
          }}
          className={`${triggerBase} ${
            disabled || !brandValid
              ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed'
              : modelError || (!modelValid && model)
              ? 'bg-red-50 border-red-400 text-red-900 hover:border-red-500'
              : modelValid
              ? 'bg-white border-teal-300 text-slate-900 hover:border-teal-500'
              : 'bg-white border-slate-300 text-slate-700 hover:border-teal-500'
          }`}
        >
          <span className="truncate font-mono font-semibold">
            {!brandValid
              ? 'Select valid SAP Brand first'
              : model || `-- Select SAP Model (${availableModels.length}) --`}
          </span>
          <span className="flex items-center gap-1 shrink-0">
            {modelValid && <Check className="w-3.5 h-3.5 text-emerald-600" />}
            {!modelValid && (model || modelError) && <AlertCircle className="w-3.5 h-3.5 text-red-500" />}
            {!disabled && brandValid && <ChevronDown className="w-3.5 h-3.5 text-slate-400" />}
          </span>
        </button>

        {modelError && !modelValid && (
          <p className="text-[10px] text-red-600 font-medium mt-0.5 leading-tight">{modelError}</p>
        )}

        {modelOpen && !disabled && brandValid && (
          <div className="absolute z-50 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden">
            <div className="p-1.5 border-b border-slate-100 flex items-center gap-1.5 bg-slate-50">
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input
                type="text"
                autoFocus
                value={modelQuery}
                onChange={(e) => setModelQuery(e.target.value)}
                placeholder={`Filter ${availableModels.length} models for ${canonicalBrand}...`}
                className="w-full text-xs bg-transparent focus:outline-none text-slate-800"
              />
            </div>
            <div className="max-h-52 overflow-y-auto divide-y divide-slate-50">
              {filteredModels.length === 0 ? (
                <div className="px-3 py-3 text-[11px] text-slate-400 text-center">
                  No SAP model matching "{modelQuery}" for {canonicalBrand}
                </div>
              ) : (
                filteredModels.map((m) => {
                  const active = canonicalModel === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => handleSelectModel(m)}
                      className={`w-full px-2.5 py-1.5 text-left text-xs font-mono flex items-center justify-between hover:bg-teal-50 ${
                        active ? 'bg-teal-50 text-teal-900 font-bold' : 'text-slate-700'
                      }`}
                    >
                      <span className="truncate">{m}</span>
                      {active && <Check className="w-3.5 h-3.5 text-teal-600 shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
