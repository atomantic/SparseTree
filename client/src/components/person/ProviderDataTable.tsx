import { getProviderDisplay, PROVIDER_DISPLAY } from '../../constants/providers';
import { useState, useEffect, useRef, type ReactNode } from 'react';
import { ExternalLink, Download, Upload, Camera, Link2, Loader2, Check, AlertCircle, User, ArrowRight, ChevronDown, Zap } from '../../lib/icons';
import toast from '../../lib/toast';
import type { PersonAugmentation, MultiPlatformComparison, BuiltInProvider, ComparisonStatus, PlatformType, EditablePlatform } from '@fsf/shared';
import { api } from '../../services/api';
import { RemovePlatformLinkDialog } from './RemovePlatformLinkDialog';

/** Label for a missing death date: 'Living' or 'Unknown' when living status is known, else ''. */
const missingDeathLabel = (living?: boolean) => (living === undefined ? '' : living ? 'Living' : 'Unknown');

interface ProviderDataTableProps {
  dbId: string;
  personId: string;
  localData: {
    name: string;
    birthDate?: string;
    birthPlace?: string;
    deathDate?: string;
    deathPlace?: string;
    fatherName?: string;
    motherName?: string;
    bio?: string;
    occupations?: string[];
    alternateNames?: string[];
    childrenCount?: number;
    living?: boolean;
  };
  externalId?: string;
  augmentation: PersonAugmentation | null;
  hasPhoto: boolean;
  hasFsPhoto: boolean;
  hasWikiPhoto: boolean;
  hasAncestryPhoto: boolean;
  hasWikiTreePhoto: boolean;
  hasLinkedInPhoto: boolean;
  photoCacheBuster?: number;
  onSyncFromFamilySearch: () => Promise<void>;
  onScrapePhoto: () => Promise<void>;
  onFetchPhoto: (platform: string) => Promise<void>;
  onShowUploadDialog: () => void;
  onShowAncestryUploadDialog: () => void;
  onShowLinkInput: (platform: EditablePlatform) => void;
  onAugmentationChanged: (data: PersonAugmentation) => void;
  onPhotoChanged?: () => void;  // Called when primary photo changes to refresh parent state
  onFieldChanged?: () => void;  // Called when a field value is applied to refresh parent state
  onProcessAncestryHints?: () => Promise<void>;  // Called to process free hints on Ancestry
  syncLoading: boolean;
  scrapeLoading: boolean;
  fetchingPhotoFrom: string | null;
  hintsProcessing?: boolean;  // True when hints are being processed
}

function providerValueColor(status: ComparisonStatus): string {
  if (status === 'different') return 'text-app-warning dark:text-amber-400';
  if (status === 'more_detail') return 'text-app-accent';
  return 'text-app-text';
}

function canApplyProviderStatus(fieldName: string, status: ComparisonStatus): boolean {
  if (fieldName === 'fatherName' || fieldName === 'motherName') return status === 'missing_local';
  return status === 'different' || status === 'missing_local' || status === 'more_detail';
}

function PhotoPreview({ src, alt, isPrimary }: { src: string | null; alt: string; isPrimary: boolean }) {
  return src ? (
    <img
      src={src}
      alt={alt}
      className={`w-8 h-8 shrink-0 rounded object-cover border ${isPrimary ? 'border-app-accent ring-1 ring-app-accent' : 'border-app-border'}`}
    />
  ) : (
    <span className="w-8 h-8 shrink-0 rounded bg-app-bg border border-app-border flex items-center justify-center">
      <User size={14} className="text-app-text-subtle" />
    </span>
  );
}

function PhotoThumbnail({
  src,
  alt,
  providerName,
  onUsePhoto,
  onSetPrimary,
  loading,
  showUseButton = false,
  showSetPrimaryButton = false,
  isPrimary = false,
}: {
  src: string | null;
  alt: string;
  providerName: string;
  onUsePhoto?: () => void;
  onSetPrimary?: () => void;
  loading?: boolean;
  showUseButton?: boolean;
  showSetPrimaryButton?: boolean;
  isPrimary?: boolean;
}) {
  // Determine which action to show: download (fetch) or use as primary
  const showAction = showUseButton || showSetPrimaryButton;
  const handleClick = showSetPrimaryButton ? onSetPrimary : onUsePhoto;
  const buttonTitle = showSetPrimaryButton ? "Use as primary" : "Fetch this photo";
  const buttonLabel = showSetPrimaryButton ? `Use ${providerName} photo as primary` : `Fetch photo from ${providerName}`;

  return (
    <div className="relative group w-8">
      <PhotoPreview src={src} alt={alt} isPrimary={isPrimary} />
      {showAction && handleClick && (
        <button
          onClick={handleClick}
          type="button"
          disabled={loading}
          aria-label={buttonLabel}
          aria-busy={loading}
          className={`absolute inset-0 flex items-center justify-center bg-black/50 rounded ${src ? 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 transition-opacity' : 'opacity-100'}`}
          title={buttonTitle}
        >
          {loading ? (
            <Loader2 size={12} className="animate-spin text-white" />
          ) : showSetPrimaryButton ? (
            <ArrowRight size={12} className="text-white" />
          ) : (
            <Camera size={12} className="text-white" />
          )}
        </button>
      )}
    </div>
  );
}

// Field labels for display
const FIELD_LABELS: Record<string, string> = {
  name: 'Name',
  birthDate: 'Birth Date',
  birthPlace: 'Birth Place',
  deathDate: 'Death Date',
  deathPlace: 'Death Place',
  fatherName: 'Father',
  motherName: 'Mother',
};

interface MobileProviderCardsProps {
  localData: ProviderDataTableProps['localData'];
  sparseTreePhotoUrl: string | null;
  fsPhotoUrl: string | null;
  ancestryPhotoUrl: string | null;
  wikiTreePhotoUrl: string | null;
  wikiPhotoUrl: string | null;
  linkedInPhotoUrl: string | null;
  hasPhoto: boolean;
  hasFsPhoto: boolean;
  hasAncestryPhoto: boolean;
  hasWikiTreePhoto: boolean;
  hasWikiPhoto: boolean;
  hasLinkedInPhoto: boolean;
  fsUrl: string;
  ancestryPlatform: { url: string } | undefined;
  wikiTreePlatform: { url: string } | undefined;
  wikiPlatform: { url: string } | undefined;
  linkedInPlatform: { url: string } | undefined;
  refreshingProvider: string | null;
  applyingField: string | null;
  syncLoading: boolean;
  scrapeLoading: boolean;
  fetchingPhotoFrom: string | null;
  onSyncFromFamilySearch: () => Promise<void>;
  onScrapePhoto: () => Promise<void>;
  onFetchPhoto: (platform: string) => Promise<void>;
  onShowUploadDialog: () => void;
  onShowAncestryUploadDialog: () => void;
  renderLinkActions: (platform: EditablePlatform, isLinked: boolean) => ReactNode;
  handleRefreshProvider: (provider: BuiltInProvider) => Promise<void>;
  handleUseValue: (fieldName: string, provider: BuiltInProvider, value: string | null) => Promise<void>;
  handleUsePhoto: (provider: BuiltInProvider) => Promise<void>;
  getProviderValue: (provider: string, fieldName: string) => { value: string | null; status: ComparisonStatus; url?: string };
  getLocalUrl: (fieldName: string) => string | undefined;
  getDifferenceCount: (provider: string) => number;
}

function ProviderCard({
  providerKey,
  photoUrl,
  hasProviderPhoto,
  url,
  isLinked,
  differenceCount,
  isPrimary = false,
  onDownload,
  onUpload,
  linkActions,
  onFetchPhotoAction,
  onUsePhotoAction,
  downloading,
  fetchingPhoto,
  showPhotoUseButton,
  showPhotoSetPrimaryButton,
  applyingField,
  localData,
  renderMobileField,
}: {
  providerKey: PlatformType | 'sparsetree';
  photoUrl: string | null;
  hasProviderPhoto: boolean;
  url?: string;
  isLinked: boolean;
  differenceCount: number;
  isPrimary?: boolean;
  onDownload?: () => void;
  onUpload?: () => void;
  linkActions?: ReactNode;
  onFetchPhotoAction?: () => void;
  onUsePhotoAction?: () => void;
  downloading?: boolean;
  fetchingPhoto?: boolean;
  showPhotoUseButton?: boolean;
  showPhotoSetPrimaryButton?: boolean;
  applyingField: string | null;
  localData: ProviderDataTableProps['localData'];
  renderMobileField: (fieldName: string, localValue: string | undefined, provider: string, showUseButton?: boolean) => ReactNode;
}) {
  const [isExpanded, setIsExpanded] = useState(isPrimary);
  const providerInfo = getProviderDisplay(providerKey);

  return (
    <div className="border-b border-app-border/50 last:border-0">
      <div className={`flex items-center gap-1 py-1.5 pl-1.5 pr-2.5 ${isPrimary ? 'bg-app-accent/5' : ''}`}>
        <button
          type="button"
          aria-expanded={isExpanded}
          onClick={() => setIsExpanded(expanded => !expanded)}
          className="flex flex-1 min-w-0 items-center gap-2 rounded p-1 text-left cursor-pointer hover:bg-app-hover/30"
        >
          <PhotoPreview src={photoUrl} alt="" isPrimary={isPrimary && hasProviderPhoto} />
          <span className="flex-1 min-w-0">
            <span className={`block text-xs font-medium ${isLinked ? providerInfo.text : 'text-app-text-muted'}`}>
              {providerInfo.name}
            </span>
            <span className="flex items-center gap-1 mt-0.5">
              {isPrimary ? (
                <span className="text-[10px] text-app-accent font-medium">Primary</span>
              ) : isLinked ? (
                differenceCount > 0 ? (
                  <span className="text-[10px] text-app-warning dark:text-amber-400 flex items-center gap-0.5">
                    <AlertCircle size={8} /> {differenceCount} diff
                  </span>
                ) : (
                  <span className="text-[10px] text-app-success dark:text-green-400 flex items-center gap-0.5">
                    <Check size={8} /> Linked
                  </span>
                )
              ) : (
                <span className="text-[10px] text-app-text-subtle">Not linked</span>
              )}
            </span>
          </span>
          <ChevronDown
            size={16}
            className={`shrink-0 text-app-text-muted transition-transform ${isExpanded ? 'rotate-180' : ''}`}
          />
        </button>
        {url && (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className={`p-1.5 rounded ${providerInfo.bg} ${providerInfo.text} hover:opacity-80`}
            aria-label={`Open ${providerInfo.name} profile`}
            title={`Open ${providerInfo.name} profile`}
          >
            <ExternalLink size={14} />
          </a>
        )}
        {isLinked && onDownload && (
          <button
            type="button"
            onClick={onDownload}
            disabled={downloading}
            className={`p-1.5 rounded ${providerInfo.bg} ${providerInfo.text} hover:opacity-80 disabled:opacity-50`}
            aria-label={`Download from ${providerInfo.name}`}
            title={`Download from ${providerInfo.name}`}
          >
            {downloading ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
          </button>
        )}
        {isLinked && onUpload && (
          <button
            type="button"
            onClick={onUpload}
            className={`p-1.5 rounded ${providerInfo.bg} ${providerInfo.text} hover:opacity-80`}
            aria-label={`Upload to ${providerInfo.name}`}
            title={`Upload to ${providerInfo.name}`}
          >
            <Upload size={14} />
          </button>
        )}
      </div>
      {linkActions && <div className="px-3 pb-1.5">{linkActions}</div>}

      {/* Expanded content */}
      {isExpanded && (
        <div className="px-3 pb-2.5 bg-app-bg/30">
          {/* Photo row with use button */}
          {providerKey !== 'sparsetree' && (showPhotoUseButton || showPhotoSetPrimaryButton) && (
            <div className="flex items-center justify-between py-1.5 border-b border-app-border/30">
              <div>
                <div className="text-[10px] text-app-text-muted uppercase">Photo</div>
                <div className="text-xs text-app-text">
                  {hasProviderPhoto ? 'Available' : 'Not fetched'}
                </div>
              </div>
              {showPhotoUseButton && onFetchPhotoAction && (
                <button
                  type="button"
                  onClick={onFetchPhotoAction}
                  aria-label={`Fetch photo from ${providerInfo.name}`}
                  disabled={fetchingPhoto}
                  className="px-2 py-1 rounded text-[10px] bg-app-accent/20 text-app-accent hover:bg-app-accent/30 disabled:opacity-50"
                >
                  {fetchingPhoto ? <Loader2 size={10} className="animate-spin" /> : 'Fetch'}
                </button>
              )}
              {showPhotoSetPrimaryButton && onUsePhotoAction && (
                <button
                  type="button"
                  onClick={onUsePhotoAction}
                  aria-label={`Use as Primary photo from ${providerInfo.name}`}
                  disabled={applyingField === `photo-${providerKey}`}
                  className="px-2 py-1 rounded text-[10px] bg-app-accent/20 text-app-accent hover:bg-app-accent/30 disabled:opacity-50"
                >
                  {applyingField === `photo-${providerKey}` ? <Loader2 size={10} className="animate-spin" /> : 'Use as Primary'}
                </button>
              )}
            </div>
          )}

          {/* Fields */}
          {providerKey === 'sparsetree' ? (
            // SparseTree shows local data
            <>
              {renderMobileField('name', localData.name, 'sparsetree', false)}
              {renderMobileField('birthDate', localData.birthDate, 'sparsetree', false)}
              {renderMobileField('birthPlace', localData.birthPlace, 'sparsetree', false)}
              {renderMobileField('deathDate', localData.deathDate || missingDeathLabel(localData.living), 'sparsetree', false)}
              {renderMobileField('deathPlace', localData.deathPlace, 'sparsetree', false)}
              {renderMobileField('fatherName', localData.fatherName, 'sparsetree', false)}
              {renderMobileField('motherName', localData.motherName, 'sparsetree', false)}
            </>
          ) : isLinked ? (
            // Provider shows their data with "Use" buttons
            <>
              {renderMobileField('name', localData.name, providerKey)}
              {renderMobileField('birthDate', localData.birthDate, providerKey)}
              {renderMobileField('birthPlace', localData.birthPlace, providerKey)}
              {renderMobileField('deathDate', localData.deathDate, providerKey)}
              {renderMobileField('deathPlace', localData.deathPlace, providerKey)}
              {renderMobileField('fatherName', localData.fatherName, providerKey)}
              {renderMobileField('motherName', localData.motherName, providerKey)}
            </>
          ) : (
            <div className="py-2 text-xs text-app-text-subtle text-center">
              Link this provider to see data
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function MobileProviderCards({
  localData,
  sparseTreePhotoUrl,
  fsPhotoUrl,
  ancestryPhotoUrl,
  wikiTreePhotoUrl,
  wikiPhotoUrl,
  linkedInPhotoUrl,
  hasPhoto,
  hasFsPhoto,
  hasAncestryPhoto,
  hasWikiTreePhoto,
  hasWikiPhoto,
  hasLinkedInPhoto,
  fsUrl,
  ancestryPlatform,
  wikiTreePlatform,
  wikiPlatform,
  linkedInPlatform,
  refreshingProvider,
  applyingField,
  syncLoading,
  scrapeLoading,
  fetchingPhotoFrom,
  onSyncFromFamilySearch,
  onScrapePhoto,
  onFetchPhoto,
  onShowUploadDialog,
  onShowAncestryUploadDialog,
  renderLinkActions,
  handleRefreshProvider,
  handleUseValue,
  handleUsePhoto,
  getProviderValue,
  getLocalUrl,
  getDifferenceCount,
}: MobileProviderCardsProps) {
  // Render a field row for mobile
  const renderMobileField = (
    fieldName: string,
    localValue: string | undefined,
    provider: string,
    showUseButton = true
  ) => {
    const pv = getProviderValue(provider, fieldName);
    if (!pv.value && !localValue) return null;

    const isDifferent = pv.status === 'different';
    const canUse = showUseButton && canApplyProviderStatus(fieldName, pv.status) && pv.value;
    const fieldKey = `${fieldName}-${provider}`;
    const isApplying = applyingField === fieldKey;
    const localUrl = getLocalUrl(fieldName);

    return (
      <div key={fieldName} className="flex items-start justify-between gap-2 py-1.5 border-b border-app-border/30 last:border-0">
        <div className="flex-1 min-w-0">
          <div className="text-[10px] text-app-text-muted uppercase">{FIELD_LABELS[fieldName]}</div>
          <div className="text-xs">
            {provider === 'sparsetree' ? (
              localUrl && localValue ? (
                <a href={localUrl} className="text-app-accent hover:underline">{localValue}</a>
              ) : (
                <span className="text-app-text">{localValue || '—'}</span>
              )
            ) : (
              pv.value ? (
                <span className={providerValueColor(pv.status)}>
                  {pv.url ? (
                    <a href={pv.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                      {pv.value}
                    </a>
                  ) : (
                    pv.value
                  )}
                  {isDifferent && <AlertCircle size={10} className="inline ml-1 text-amber-500" />}
                  {pv.status === 'more_detail' && <span className="ml-1 text-[10px]">More detail</span>}
                </span>
              ) : (
                <span className="text-app-text-subtle">—</span>
              )
            )}
          </div>
        </div>
        {canUse && (
          <button
            type="button"
            onClick={() => handleUseValue(fieldName, provider as BuiltInProvider, pv.value)}
            disabled={isApplying}
            aria-label={`Use ${FIELD_LABELS[fieldName]} from ${getProviderDisplay(provider).name}`}
            className="flex-shrink-0 px-2 py-1 rounded text-[10px] bg-app-accent/20 text-app-accent hover:bg-app-accent/30 disabled:opacity-50"
          >
            {isApplying ? <Loader2 size={10} className="animate-spin" /> : 'Use'}
          </button>
        )}
      </div>
    );
  };

  const cardFields = { localData, renderMobileField, applyingField };

  return (
    <div className="md:hidden">
      {/* SparseTree - Primary */}
      <ProviderCard
        {...cardFields}
        providerKey="sparsetree"
        photoUrl={sparseTreePhotoUrl}
        hasProviderPhoto={hasPhoto}
        isLinked={true}
        differenceCount={0}
        isPrimary
      />

      {/* FamilySearch */}
      <ProviderCard
        {...cardFields}
        providerKey="familysearch"
        photoUrl={fsPhotoUrl}
        hasProviderPhoto={hasFsPhoto}
        url={fsUrl}
        isLinked={true}
        differenceCount={getDifferenceCount('familysearch')}
        onDownload={onSyncFromFamilySearch}
        onUpload={onShowUploadDialog}
        downloading={syncLoading}
        fetchingPhoto={scrapeLoading}
        showPhotoUseButton={!hasFsPhoto}
        showPhotoSetPrimaryButton={hasFsPhoto}
        onFetchPhotoAction={onScrapePhoto}
        onUsePhotoAction={() => handleUsePhoto('familysearch')}
      />

      {/* Ancestry */}
      <ProviderCard
        {...cardFields}
        providerKey="ancestry"
        photoUrl={ancestryPhotoUrl}
        hasProviderPhoto={hasAncestryPhoto}
        url={ancestryPlatform?.url}
        isLinked={!!ancestryPlatform}
        differenceCount={getDifferenceCount('ancestry')}
        onDownload={ancestryPlatform ? () => handleRefreshProvider('ancestry') : undefined}
        onUpload={ancestryPlatform ? onShowAncestryUploadDialog : undefined}
        linkActions={renderLinkActions('ancestry', !!ancestryPlatform)}
        downloading={refreshingProvider === 'ancestry'}
        fetchingPhoto={fetchingPhotoFrom === 'ancestry'}
        showPhotoUseButton={!!ancestryPlatform && !hasAncestryPhoto}
        showPhotoSetPrimaryButton={hasAncestryPhoto}
        onFetchPhotoAction={() => onFetchPhoto('ancestry')}
        onUsePhotoAction={() => handleUsePhoto('ancestry')}
      />

      {/* WikiTree */}
      <ProviderCard
        {...cardFields}
        providerKey="wikitree"
        photoUrl={wikiTreePhotoUrl}
        hasProviderPhoto={hasWikiTreePhoto}
        url={wikiTreePlatform?.url}
        isLinked={!!wikiTreePlatform}
        differenceCount={getDifferenceCount('wikitree')}
        onDownload={wikiTreePlatform ? () => handleRefreshProvider('wikitree') : undefined}
        linkActions={renderLinkActions('wikitree', !!wikiTreePlatform)}
        downloading={refreshingProvider === 'wikitree'}
        fetchingPhoto={fetchingPhotoFrom === 'wikitree'}
        showPhotoUseButton={!!wikiTreePlatform && !hasWikiTreePhoto}
        showPhotoSetPrimaryButton={hasWikiTreePhoto}
        onFetchPhotoAction={() => onFetchPhoto('wikitree')}
        onUsePhotoAction={() => handleUsePhoto('wikitree')}
      />

      {/* Wikipedia */}
      <ProviderCard
        {...cardFields}
        providerKey="wikipedia"
        photoUrl={wikiPhotoUrl}
        hasProviderPhoto={hasWikiPhoto}
        url={wikiPlatform?.url}
        isLinked={!!wikiPlatform}
        differenceCount={0}
        linkActions={renderLinkActions('wikipedia', !!wikiPlatform)}
        fetchingPhoto={fetchingPhotoFrom === 'wikipedia'}
        showPhotoUseButton={!!wikiPlatform && !hasWikiPhoto}
        onFetchPhotoAction={() => onFetchPhoto('wikipedia')}
      />

      {/* LinkedIn */}
      <ProviderCard
        {...cardFields}
        providerKey="linkedin"
        photoUrl={linkedInPhotoUrl}
        hasProviderPhoto={hasLinkedInPhoto}
        url={linkedInPlatform?.url}
        isLinked={!!linkedInPlatform}
        differenceCount={0}
        linkActions={renderLinkActions('linkedin', !!linkedInPlatform)}
        fetchingPhoto={fetchingPhotoFrom === 'linkedin'}
        showPhotoUseButton={!!linkedInPlatform && !hasLinkedInPhoto}
        onFetchPhotoAction={() => onFetchPhoto('linkedin')}
      />
    </div>
  );
}

export function ProviderDataTable({
  dbId,
  personId,
  localData,
  externalId,
  augmentation,
  hasPhoto,
  hasFsPhoto,
  hasWikiPhoto,
  hasAncestryPhoto,
  hasWikiTreePhoto,
  hasLinkedInPhoto,
  photoCacheBuster,
  onSyncFromFamilySearch,
  onScrapePhoto,
  onFetchPhoto,
  onShowUploadDialog,
  onShowAncestryUploadDialog,
  onShowLinkInput,
  onAugmentationChanged,
  onPhotoChanged,
  onFieldChanged,
  onProcessAncestryHints,
  syncLoading,
  scrapeLoading,
  fetchingPhotoFrom,
  hintsProcessing,
}: ProviderDataTableProps) {
  const [comparison, setComparison] = useState<MultiPlatformComparison | null>(null);
  const [refreshingProvider, setRefreshingProvider] = useState<string | null>(null);
  const [applyingField, setApplyingField] = useState<string | null>(null); // Track which field is being applied
  const prevSyncLoading = useRef(syncLoading);
  const [removingPlatform, setRemovingPlatform] = useState<EditablePlatform | null>(null);
  const linkButtonRef = useRef<HTMLButtonElement | null>(null);
  // Get platform info from augmentation
  const wikiPlatform = augmentation?.platforms?.find(p => p.platform === 'wikipedia');
  const ancestryPlatform = augmentation?.platforms?.find(p => p.platform === 'ancestry');
  const wikiTreePlatform = augmentation?.platforms?.find(p => p.platform === 'wikitree');
  const linkedInPlatform = augmentation?.platforms?.find(p => p.platform === 'linkedin');

  const renderLinkActions = (platform: EditablePlatform, isLinked: boolean) => {
    const provider = getProviderDisplay(platform);
    const buttonClass = `inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs whitespace-nowrap ${provider.bg} ${provider.text} hover:opacity-80`;
    return (
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={() => onShowLinkInput(platform)}
          className={buttonClass}
          aria-label={isLinked ? `Change link for ${provider.name}` : `Link ${provider.name}`}
        >
          <Link2 size={10} /> {isLinked ? 'Change link' : 'Link'}
        </button>
        {isLinked && (
          <button
            type="button"
            onClick={event => {
              linkButtonRef.current = event.currentTarget.parentElement?.querySelector('button') ?? null;
              setRemovingPlatform(platform);
            }}
            className={buttonClass}
            aria-label={`Remove link for ${provider.name}`}
          >
            Remove link
          </button>
        )}
      </div>
    );
  };

  // Reload after either genealogy provider link changes.
  useEffect(() => {
    let current = true;
    setComparison(null);
    api.getMultiPlatformComparison(dbId, personId)
      .then(data => { if (current) setComparison(data); })
      .catch(() => null);
    return () => { current = false; };
  }, [dbId, personId, ancestryPlatform?.url, wikiTreePlatform?.url]);

  // Reload comparison after FamilySearch download completes
  useEffect(() => {
    if (prevSyncLoading.current && !syncLoading) {
      api.getMultiPlatformComparison(dbId, personId)
        .then(setComparison)
        .catch(() => null);
    }
    prevSyncLoading.current = syncLoading;
  }, [syncLoading, dbId, personId]);

  const handleRefreshProvider = async (provider: BuiltInProvider) => {
    setRefreshingProvider(provider);
    const result = await api.refreshFromProvider(dbId, personId, provider).catch(err => {
      toast.error(`Failed to refresh from ${getProviderDisplay(provider).name}: ${err.message}`);
      return null;
    });

    if (result) {
      toast.success(`Refreshed data from ${getProviderDisplay(provider).name}`);
      // Reload comparison
      const newComparison = await api.getMultiPlatformComparison(dbId, personId).catch(() => null);
      if (newComparison) setComparison(newComparison);

      // Also fetch photo from the provider as part of download
      await onFetchPhoto(provider).catch(() => null);
    }
    setRefreshingProvider(null);
  };


  // Handle "Use" button - apply a field value from provider data
  const handleUseValue = async (fieldName: string, provider: BuiltInProvider, value: string | null) => {
    if (!value) return;

    const fieldKey = `${fieldName}-${provider}`;
    setApplyingField(fieldKey);

    // Handle parent fields specially - they create edges, not overrides
    if (fieldName === 'fatherName' || fieldName === 'motherName') {
      const parentType = fieldName === 'fatherName' ? 'father' : 'mother';
      const result = await api.useProviderParent(dbId, personId, parentType, provider).catch(err => {
        toast.error(`Failed to apply ${parentType} from ${getProviderDisplay(provider).name}: ${err.message}`);
        return null;
      });

      if (result) {
        toast.success(`Applied ${parentType} link from ${getProviderDisplay(provider).name}: ${result.parentName}`);
        // Reload comparison and notify parent
        const newComparison = await api.getMultiPlatformComparison(dbId, personId).catch(() => null);
        if (newComparison) setComparison(newComparison);
        onFieldChanged?.();
      }
    } else {
      // Regular fields use local override system
      const result = await api.useProviderField(dbId, personId, fieldName, provider, value).catch(err => {
        toast.error(`Failed to apply ${fieldName} from ${getProviderDisplay(provider).name}: ${err.message}`);
        return null;
      });

      if (result) {
        toast.success(`Applied ${fieldName} from ${getProviderDisplay(provider).name}`);
        // Reload comparison and notify parent
        const newComparison = await api.getMultiPlatformComparison(dbId, personId).catch(() => null);
        if (newComparison) setComparison(newComparison);
        onFieldChanged?.();
      }
    }

    setApplyingField(null);
  };

  // Handle "Use" photo - set provider photo as primary
  const handleUsePhoto = async (provider: BuiltInProvider) => {
    const fieldKey = `photo-${provider}`;
    setApplyingField(fieldKey);

    const result = await api.useProviderPhoto(dbId, personId, provider).catch(err => {
      toast.error(`Failed to set ${getProviderDisplay(provider).name} photo as primary: ${err.message}`);
      return null;
    });

    if (result) {
      toast.success(`Set ${getProviderDisplay(provider).name} photo as primary`);
      // Notify parent to refresh photo state
      onPhotoChanged?.();
    }

    setApplyingField(null);
  };


  // Build FamilySearch URL
  const fsId = externalId || personId;
  const fsUrl = `https://www.familysearch.org/tree/person/details/${fsId}`;

  // Get field values from comparison data
  const getProviderValue = (provider: string, fieldName: string): { value: string | null; status: ComparisonStatus; url?: string } => {
    if (!comparison) return { value: null, status: 'missing_provider' };
    const field = comparison.fields.find(f => f.fieldName === fieldName);
    if (!field) return { value: null, status: 'missing_provider' };
    const pv = field.providerValues[provider];
    return pv || { value: null, status: 'missing_provider' };
  };

  // Get local URL for a field (e.g., parent links to SparseTree person page)
  const getLocalUrl = (fieldName: string): string | undefined => {
    if (!comparison) return undefined;
    return comparison.fields.find(f => f.fieldName === fieldName)?.localUrl;
  };

  // Render a provider field value, linking it when a URL is available
  // Includes a "Use" button for actionable values
  const renderProviderValue = (provider: string, fieldName: string, showUseButton = true) => {
    const pv = getProviderValue(provider, fieldName);
    if (!pv.value) return '';
    const colorClass = providerValueColor(pv.status);
    const isExternal = pv.url?.startsWith('http');
    const fieldKey = `${fieldName}-${provider}`;
    const isApplying = applyingField === fieldKey;

    const canUse = showUseButton && canApplyProviderStatus(fieldName, pv.status) && pv.value;

    return (
      <div className="flex flex-col gap-0.5">
        {pv.url ? (
          <a href={pv.url} {...(isExternal ? { target: '_blank', rel: 'noopener noreferrer' } : {})} className={`${colorClass} hover:underline`}>{pv.value}</a>
        ) : (
          <span className={colorClass}>{pv.value}</span>
        )}
        {pv.status === 'more_detail' && <span className={`text-[10px] ${colorClass}`}>More detail</span>}
        {canUse && (
          <button
            onClick={() => handleUseValue(fieldName, provider as BuiltInProvider, pv.value)}
            disabled={isApplying}
            aria-label={`Use ${FIELD_LABELS[fieldName]} from ${getProviderDisplay(provider).name}`}
            className="inline-flex items-center gap-1 w-fit px-1.5 py-0.5 rounded text-[10px] font-medium bg-app-accent/20 text-app-accent hover:bg-app-accent/30 disabled:opacity-50"
            title={`Use this value from ${getProviderDisplay(provider).name}`}
          >
            {isApplying ? <Loader2 size={10} className="animate-spin" /> : 'Use'}
          </button>
        )}
      </div>
    );
  };

  // Count differences for a provider
  const getDifferenceCount = (provider: string): number => {
    if (!comparison) return 0;
    return comparison.fields.filter(f => f.providerValues[provider]?.status === 'different').length;
  };

  // Provider photo URLs with cache buster to force refresh after downloads
  // Use comparison's generatedAt timestamp as the cache buster
  const cacheBuster = photoCacheBuster ?? (comparison?.generatedAt ? new Date(comparison.generatedAt).getTime() : undefined);

  // SparseTree row always shows the primary (user-selected) photo - this is our source of truth
  const sparseTreePhotoUrl = hasPhoto ? api.getPhotoUrl(personId, cacheBuster) : null;

  const fsPhotoUrl = hasFsPhoto ? api.getFsPhotoUrl(personId, cacheBuster) : null;
  const ancestryPhotoUrl = hasAncestryPhoto ? api.getAncestryPhotoUrl(personId, cacheBuster) : null;
  const wikiTreePhotoUrl = hasWikiTreePhoto ? api.getWikiTreePhotoUrl(personId, cacheBuster) : null;
  const wikiPhotoUrl = hasWikiPhoto ? api.getWikiPhotoUrl(personId, cacheBuster) : null;
  const linkedInPhotoUrl = hasLinkedInPhoto ? api.getLinkedInPhotoUrl(personId, cacheBuster) : null;

  // Get linked providers from comparison
  const linkedProviders = comparison?.providers.filter(p => p.isLinked) || [];

  return (
    <div className="bg-app-card rounded-lg border border-app-border">
      {/* Header */}
      <div className="px-4 py-2 border-b border-app-border">
        <h2 className="text-sm font-semibold text-app-text-secondary">Provider Data</h2>
      </div>

      {/* Mobile Card View - shown on small screens */}
      <MobileProviderCards
        localData={localData}
        sparseTreePhotoUrl={sparseTreePhotoUrl}
        fsPhotoUrl={fsPhotoUrl}
        ancestryPhotoUrl={ancestryPhotoUrl}
        wikiTreePhotoUrl={wikiTreePhotoUrl}
        wikiPhotoUrl={wikiPhotoUrl}
        linkedInPhotoUrl={linkedInPhotoUrl}
        hasPhoto={hasPhoto}
        hasFsPhoto={hasFsPhoto}
        hasAncestryPhoto={hasAncestryPhoto}
        hasWikiTreePhoto={hasWikiTreePhoto}
        hasWikiPhoto={hasWikiPhoto}
        hasLinkedInPhoto={hasLinkedInPhoto}
        fsUrl={fsUrl}
        ancestryPlatform={ancestryPlatform}
        wikiTreePlatform={wikiTreePlatform}
        wikiPlatform={wikiPlatform}
        linkedInPlatform={linkedInPlatform}
        refreshingProvider={refreshingProvider}
        applyingField={applyingField}
        syncLoading={syncLoading}
        scrapeLoading={scrapeLoading}
        fetchingPhotoFrom={fetchingPhotoFrom}
        onSyncFromFamilySearch={onSyncFromFamilySearch}
        onScrapePhoto={onScrapePhoto}
        onFetchPhoto={onFetchPhoto}
        onShowUploadDialog={onShowUploadDialog}
        onShowAncestryUploadDialog={onShowAncestryUploadDialog}
        renderLinkActions={renderLinkActions}
        handleRefreshProvider={handleRefreshProvider}
        handleUseValue={handleUseValue}
        handleUsePhoto={handleUsePhoto}
        getProviderValue={getProviderValue}
        getLocalUrl={getLocalUrl}
        getDifferenceCount={getDifferenceCount}
      />

      {/* Desktop Table View - hidden on small screens */}
      <div className="overflow-x-auto hidden md:block">
        <table className="w-full text-xs">
          <thead>
            <tr className="bg-app-bg/30 text-left">
              <th className="px-2 py-1.5 font-medium text-app-text-muted text-xs">Source</th>
              <th className="px-2 py-1.5 font-medium text-app-text-muted text-xs w-10">Photo</th>
              <th className="px-2 py-1.5 font-medium text-app-text-muted text-xs">Name</th>
              <th className="px-2 py-1.5 font-medium text-app-text-muted text-xs">Birth Date</th>
              <th className="px-2 py-1.5 font-medium text-app-text-muted text-xs">Birth Place</th>
              <th className="px-2 py-1.5 font-medium text-app-text-muted text-xs">Death Date</th>
              <th className="px-2 py-1.5 font-medium text-app-text-muted text-xs">Death Place</th>
              <th className="px-2 py-1.5 font-medium text-app-text-muted text-xs">Father</th>
              <th className="px-2 py-1.5 font-medium text-app-text-muted text-xs">Mother</th>
              <th className="px-2 py-1.5 font-medium text-app-text-muted text-xs">Status</th>
              <th className="px-2 py-1.5 font-medium text-app-text-muted text-xs text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {/* SparseTree - Primary row */}
            <tr className="border-t border-app-border/50 bg-app-accent/5">
              <td className="px-2 py-1.5">
                <span className={`font-medium text-xs ${PROVIDER_DISPLAY.sparsetree.text}`}>
                  {PROVIDER_DISPLAY.sparsetree.name}
                </span>
              </td>
              <td className="px-2 py-1.5">
                <PhotoThumbnail src={sparseTreePhotoUrl} alt={localData.name} providerName={PROVIDER_DISPLAY.sparsetree.name} />
              </td>
              <td className="px-2 py-1.5 text-app-text font-medium text-xs">{localData.name}</td>
              <td className="px-2 py-1.5 text-app-text text-xs">{localData.birthDate || ''}</td>
              <td className="px-2 py-1.5 text-app-text text-xs">{localData.birthPlace || ''}</td>
              <td className="px-2 py-1.5 text-app-text text-xs">{localData.deathDate || missingDeathLabel(localData.living)}</td>
              <td className="px-2 py-1.5 text-app-text text-xs">{localData.deathPlace || ''}</td>
              <td className="px-2 py-1.5 text-app-text text-xs">
                {localData.fatherName ? (
                  getLocalUrl('fatherName') ? <a href={getLocalUrl('fatherName')} className="text-app-accent hover:underline">{localData.fatherName}</a> : localData.fatherName
                ) : ''}
              </td>
              <td className="px-2 py-1.5 text-app-text text-xs">
                {localData.motherName ? (
                  getLocalUrl('motherName') ? <a href={getLocalUrl('motherName')} className="text-app-accent hover:underline">{localData.motherName}</a> : localData.motherName
                ) : ''}
              </td>
              <td className="px-2 py-1.5">
                <span className="text-xs text-app-accent font-medium">Primary</span>
              </td>
              <td className="px-2 py-1.5 text-right">
              </td>
            </tr>

            {/* FamilySearch */}
            <tr className="border-t border-app-border/50 hover:bg-app-hover/30">
              <td className="px-2 py-1.5">
                <a
                  href={fsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-flex items-center gap-1 text-xs ${PROVIDER_DISPLAY.familysearch.text} hover:opacity-80`}
                >
                  {PROVIDER_DISPLAY.familysearch.name}
                  <ExternalLink size={10} />
                </a>
              </td>
              <td className="px-2 py-1.5">
                <PhotoThumbnail
                  src={fsPhotoUrl}
                  alt="FamilySearch photo"
                  providerName={PROVIDER_DISPLAY.familysearch.name}
                  onUsePhoto={onScrapePhoto}
                  onSetPrimary={() => handleUsePhoto('familysearch')}
                  loading={scrapeLoading || applyingField === 'photo-familysearch'}
                  showUseButton={!hasFsPhoto}
                  showSetPrimaryButton={hasFsPhoto}
                />
              </td>
              <td className="px-2 py-1.5 text-xs">{renderProviderValue('familysearch', 'name')}</td>
              <td className="px-2 py-1.5 text-xs">{renderProviderValue('familysearch', 'birthDate')}</td>
              <td className="px-2 py-1.5 text-xs">{renderProviderValue('familysearch', 'birthPlace')}</td>
              <td className="px-2 py-1.5 text-xs">{renderProviderValue('familysearch', 'deathDate')}</td>
              <td className="px-2 py-1.5 text-xs">{renderProviderValue('familysearch', 'deathPlace')}</td>
              <td className="px-2 py-1.5 text-xs">{renderProviderValue('familysearch', 'fatherName')}</td>
              <td className="px-2 py-1.5 text-xs">{renderProviderValue('familysearch', 'motherName')}</td>
              <td className="px-2 py-1.5">
                <span className="text-xs text-app-success dark:text-green-400 flex items-center gap-1">
                  <Check size={10} /> Linked
                </span>
              </td>
              <td className="px-2 py-1.5">
                <div className="flex items-center justify-end gap-1">
                  <button
                    onClick={onSyncFromFamilySearch}
                    disabled={syncLoading}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs ${PROVIDER_DISPLAY.familysearch.bg} ${PROVIDER_DISPLAY.familysearch.text} hover:opacity-80 disabled:opacity-50`}
                    title="Download from FamilySearch (includes photo)"
                  >
                    {syncLoading ? <Loader2 size={10} className="animate-spin" /> : <Download size={10} />}
                  </button>
                  <button
                    onClick={onShowUploadDialog}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs ${PROVIDER_DISPLAY.familysearch.bg} ${PROVIDER_DISPLAY.familysearch.text} hover:opacity-80`}
                    title="Upload to FamilySearch"
                  >
                    <Upload size={10} />
                  </button>
                </div>
              </td>
            </tr>

            {/* Ancestry */}
            <tr className="border-t border-app-border/50 hover:bg-app-hover/30">
              <td className="px-2 py-1.5">
                {ancestryPlatform ? (
                  <a
                    href={ancestryPlatform.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-1 text-xs ${PROVIDER_DISPLAY.ancestry.text} hover:opacity-80`}
                  >
                    {PROVIDER_DISPLAY.ancestry.name}
                    <ExternalLink size={10} />
                  </a>
                ) : (
                  <span className="text-app-text-muted text-xs">{PROVIDER_DISPLAY.ancestry.name}</span>
                )}
              </td>
              <td className="px-2 py-1.5">
                <PhotoThumbnail
                  src={ancestryPhotoUrl}
                  alt="Ancestry photo"
                  providerName={PROVIDER_DISPLAY.ancestry.name}
                  onUsePhoto={() => onFetchPhoto('ancestry')}
                  onSetPrimary={() => handleUsePhoto('ancestry')}
                  loading={fetchingPhotoFrom === 'ancestry' || applyingField === 'photo-ancestry'}
                  showUseButton={!!ancestryPlatform && !hasAncestryPhoto}
                  showSetPrimaryButton={hasAncestryPhoto}
                />
              </td>
              <td className="px-2 py-1.5 text-xs">{ancestryPlatform && renderProviderValue('ancestry', 'name')}</td>
              <td className="px-2 py-1.5 text-xs">{ancestryPlatform && renderProviderValue('ancestry', 'birthDate')}</td>
              <td className="px-2 py-1.5 text-xs">{ancestryPlatform && renderProviderValue('ancestry', 'birthPlace')}</td>
              <td className="px-2 py-1.5 text-xs">{ancestryPlatform && renderProviderValue('ancestry', 'deathDate')}</td>
              <td className="px-2 py-1.5 text-xs">{ancestryPlatform && renderProviderValue('ancestry', 'deathPlace')}</td>
              <td className="px-2 py-1.5 text-xs">{ancestryPlatform && renderProviderValue('ancestry', 'fatherName')}</td>
              <td className="px-2 py-1.5 text-xs">{ancestryPlatform && renderProviderValue('ancestry', 'motherName')}</td>
              <td className="px-2 py-1.5">
                {ancestryPlatform ? (
                  getDifferenceCount('ancestry') > 0 ? (
                    <span className="text-xs text-app-warning dark:text-amber-400 flex items-center gap-1">
                      <AlertCircle size={10} /> {getDifferenceCount('ancestry')} diff
                    </span>
                  ) : (
                    <span className="text-xs text-app-success dark:text-green-400 flex items-center gap-1">
                      <Check size={10} /> Linked
                    </span>
                  )
                ) : (
                  <span className="text-xs text-app-text-subtle">Not linked</span>
                )}
              </td>
              <td className="px-2 py-1.5">
                <div className="flex items-center justify-end gap-1">
                  {renderLinkActions('ancestry', !!ancestryPlatform)}
                  {ancestryPlatform && (
                    <>
                      <button
                        onClick={() => handleRefreshProvider('ancestry')}
                        disabled={refreshingProvider === 'ancestry'}
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs ${PROVIDER_DISPLAY.ancestry.bg} ${PROVIDER_DISPLAY.ancestry.text} hover:opacity-80 disabled:opacity-50`}
                        title="Download from Ancestry (includes photo)"
                      >
                        {refreshingProvider === 'ancestry' ? <Loader2 size={10} className="animate-spin" /> : <Download size={10} />}
                      </button>
                      <button
                        onClick={onShowAncestryUploadDialog}
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs ${PROVIDER_DISPLAY.ancestry.bg} ${PROVIDER_DISPLAY.ancestry.text} hover:opacity-80`}
                        title="Upload photo to Ancestry"
                      >
                        <Upload size={10} />
                      </button>
                      {onProcessAncestryHints && (
                        <button
                          onClick={onProcessAncestryHints}
                          disabled={hintsProcessing}
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs ${PROVIDER_DISPLAY.ancestry.bg} ${PROVIDER_DISPLAY.ancestry.text} hover:opacity-80 disabled:opacity-50`}
                          title="Process free hints on Ancestry"
                        >
                          {hintsProcessing ? <Loader2 size={10} className="animate-spin" /> : <Zap size={10} />}
                          Hints
                        </button>
                      )}
                    </>
                  )}
                </div>
              </td>
            </tr>

            {/* WikiTree */}
            <tr className="border-t border-app-border/50 hover:bg-app-hover/30">
              <td className="px-2 py-1.5">
                {wikiTreePlatform ? (
                  <a
                    href={wikiTreePlatform.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-1 text-xs ${PROVIDER_DISPLAY.wikitree.text} hover:opacity-80`}
                  >
                    {PROVIDER_DISPLAY.wikitree.name}
                    <ExternalLink size={10} />
                  </a>
                ) : (
                  <span className="text-app-text-muted text-xs">{PROVIDER_DISPLAY.wikitree.name}</span>
                )}
              </td>
              <td className="px-2 py-1.5">
                <PhotoThumbnail
                  src={wikiTreePhotoUrl}
                  alt="WikiTree photo"
                  providerName={PROVIDER_DISPLAY.wikitree.name}
                  onUsePhoto={() => onFetchPhoto('wikitree')}
                  onSetPrimary={() => handleUsePhoto('wikitree')}
                  loading={fetchingPhotoFrom === 'wikitree' || applyingField === 'photo-wikitree'}
                  showUseButton={!!wikiTreePlatform && !hasWikiTreePhoto}
                  showSetPrimaryButton={hasWikiTreePhoto}
                />
              </td>
              <td className="px-2 py-1.5 text-xs">{wikiTreePlatform && renderProviderValue('wikitree', 'name')}</td>
              <td className="px-2 py-1.5 text-xs">{wikiTreePlatform && renderProviderValue('wikitree', 'birthDate')}</td>
              <td className="px-2 py-1.5 text-xs">{wikiTreePlatform && renderProviderValue('wikitree', 'birthPlace')}</td>
              <td className="px-2 py-1.5 text-xs">{wikiTreePlatform && renderProviderValue('wikitree', 'deathDate')}</td>
              <td className="px-2 py-1.5 text-xs">{wikiTreePlatform && renderProviderValue('wikitree', 'deathPlace')}</td>
              <td className="px-2 py-1.5 text-xs">{wikiTreePlatform && renderProviderValue('wikitree', 'fatherName')}</td>
              <td className="px-2 py-1.5 text-xs">{wikiTreePlatform && renderProviderValue('wikitree', 'motherName')}</td>
              <td className="px-2 py-1.5">
                {wikiTreePlatform ? (
                  <span className="text-xs text-app-success dark:text-green-400 flex items-center gap-1">
                    <Check size={10} /> Linked
                  </span>
                ) : (
                  <span className="text-xs text-app-text-subtle">Not linked</span>
                )}
              </td>
              <td className="px-2 py-1.5">
                <div className="flex items-center justify-end gap-1">
                  {renderLinkActions('wikitree', !!wikiTreePlatform)}
                  {wikiTreePlatform && (
                    <>
                      <button
                        onClick={() => handleRefreshProvider('wikitree')}
                        disabled={refreshingProvider === 'wikitree'}
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs ${PROVIDER_DISPLAY.wikitree.bg} ${PROVIDER_DISPLAY.wikitree.text} hover:opacity-80 disabled:opacity-50`}
                        title="Download from WikiTree (includes photo)"
                      >
                        {refreshingProvider === 'wikitree' ? <Loader2 size={10} className="animate-spin" /> : <Download size={10} />}
                      </button>
                    </>
                  )}
                </div>
              </td>
            </tr>

            {/* Wikipedia */}
            <tr className="border-t border-app-border/50 hover:bg-app-hover/30">
              <td className="px-2 py-1.5">
                {wikiPlatform ? (
                  <a
                    href={wikiPlatform.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-1 text-xs ${PROVIDER_DISPLAY.wikipedia.text} hover:opacity-80`}
                  >
                    {PROVIDER_DISPLAY.wikipedia.name}
                    <ExternalLink size={10} />
                  </a>
                ) : (
                  <span className="text-app-text-muted text-xs">{PROVIDER_DISPLAY.wikipedia.name}</span>
                )}
              </td>
              <td className="px-2 py-1.5">
                <PhotoThumbnail
                  src={wikiPhotoUrl}
                  alt="Wikipedia photo"
                  providerName={PROVIDER_DISPLAY.wikipedia.name}
                  onUsePhoto={() => onFetchPhoto('wikipedia')}
                  loading={fetchingPhotoFrom === 'wikipedia'}
                  showUseButton={!!wikiPlatform && !hasWikiPhoto}
                  showSetPrimaryButton={false}
                />
              </td>
              <td className="px-2 py-1.5 text-xs"></td>
              <td className="px-2 py-1.5 text-xs"></td>
              <td className="px-2 py-1.5 text-xs"></td>
              <td className="px-2 py-1.5 text-xs"></td>
              <td className="px-2 py-1.5 text-xs"></td>
              <td className="px-2 py-1.5 text-xs"></td>
              <td className="px-2 py-1.5 text-xs"></td>
              <td className="px-2 py-1.5">
                {wikiPlatform ? (
                  <span className="text-xs text-app-success dark:text-green-400 flex items-center gap-1">
                    <Check size={10} /> Linked
                  </span>
                ) : (
                  <span className="text-xs text-app-text-subtle">Not linked</span>
                )}
              </td>
              <td className="px-2 py-1.5">
                <div className="flex items-center justify-end gap-1">
                  {renderLinkActions('wikipedia', !!wikiPlatform)}
                </div>
              </td>
            </tr>

            {/* LinkedIn */}
            <tr className="border-t border-app-border/50 hover:bg-app-hover/30">
              <td className="px-2 py-1.5">
                {linkedInPlatform ? (
                  <a
                    href={linkedInPlatform.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-1 text-xs ${PROVIDER_DISPLAY.linkedin.text} hover:opacity-80`}
                  >
                    {PROVIDER_DISPLAY.linkedin.name}
                    <ExternalLink size={10} />
                  </a>
                ) : (
                  <span className="text-app-text-muted text-xs">{PROVIDER_DISPLAY.linkedin.name}</span>
                )}
              </td>
              <td className="px-2 py-1.5">
                <PhotoThumbnail
                  src={linkedInPhotoUrl}
                  alt="LinkedIn photo"
                  providerName={PROVIDER_DISPLAY.linkedin.name}
                  onUsePhoto={() => onFetchPhoto('linkedin')}
                  loading={fetchingPhotoFrom === 'linkedin'}
                  showUseButton={!!linkedInPlatform && !hasLinkedInPhoto}
                  showSetPrimaryButton={false}
                />
              </td>
              <td className="px-2 py-1.5 text-xs"></td>
              <td className="px-2 py-1.5 text-xs"></td>
              <td className="px-2 py-1.5 text-xs"></td>
              <td className="px-2 py-1.5 text-xs"></td>
              <td className="px-2 py-1.5 text-xs"></td>
              <td className="px-2 py-1.5 text-xs"></td>
              <td className="px-2 py-1.5 text-xs"></td>
              <td className="px-2 py-1.5">
                {linkedInPlatform ? (
                  <span className="text-xs text-app-success dark:text-green-400 flex items-center gap-1">
                    <Check size={10} /> Linked
                  </span>
                ) : (
                  <span className="text-xs text-app-text-subtle">Not linked</span>
                )}
              </td>
              <td className="px-2 py-1.5">
                <div className="flex items-center justify-end gap-1">
                  {renderLinkActions('linkedin', !!linkedInPlatform)}
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {removingPlatform && (
        <RemovePlatformLinkDialog
          personId={personId}
          platform={removingPlatform}
          onClose={() => setRemovingPlatform(null)}
          onRemoved={data => {
            onAugmentationChanged(data);
            setRemovingPlatform(null);
            const link = linkButtonRef.current;
            window.requestAnimationFrame(() => link?.focus());
          }}
        />
      )}

      {/* Summary footer */}
      {comparison && (
        <div className="px-3 py-1.5 border-t border-app-border text-xs text-app-text-subtle flex items-center justify-between">
          <span>
            {linkedProviders.length} provider{linkedProviders.length !== 1 ? 's' : ''} linked
            {comparison.summary.differingFields > 0 && (
              <span className="text-app-warning dark:text-amber-400 ml-2">
                ({comparison.summary.differingFields} field{comparison.summary.differingFields !== 1 ? 's' : ''} differ)
              </span>
            )}
          </span>
          <div className="flex items-center gap-2">
            <span>Updated: {new Date(comparison.generatedAt).toLocaleDateString()}</span>
          </div>
        </div>
      )}
    </div>
  );
}
