/**
 * Horizontal Pedigree View
 *
 * Ancestry.com-style horizontal pedigree with root on the left
 * and ancestors flowing to the right. Features:
 * - DOM-based cards with SVG connector lines
 * - Expandable nodes for loading more ancestors
 * - Zoom/pan navigation
 * - Spouse display below root
 */
import { useRef, useEffect, useState, useCallback } from 'react';
import { usePanZoom } from '../../../lib/usePanZoom';
import type { AncestryTreeResult, AncestryFamilyUnit, AncestryPersonCard, ExpandAncestryRequest } from '@fsf/shared';
import { AncestorNode, RootPersonNode } from '../shared/AncestorNode';
import { TreeControls } from '../shared/TreeControls';
import { TreeToolbar } from '../shared/TreeToolbar';

interface HorizontalPedigreeViewProps {
  data: AncestryTreeResult;
  dbId: string;
  onExpand?: (request: ExpandAncestryRequest, nodeId: string) => Promise<void>;
  expandingNodes?: Set<string>;
}

interface PedigreeNodeProps {
  person: AncestryPersonCard;
  dbId: string;
  parentUnits?: AncestryFamilyUnit[];
  lineage: 'paternal' | 'maternal';
  generation: number;
  generations: number;
  isFirst: boolean;
  isLast: boolean;
  onExpand?: (personId: string, isFather: boolean) => Promise<void>;
  expandingNodes: Set<string>;
}

function PedigreeNode({
  person,
  dbId,
  parentUnits,
  lineage,
  generation,
  generations,
  isFirst,
  isLast,
  onExpand,
  expandingNodes,
}: PedigreeNodeProps) {
  // Find the biological parent unit (usually the first one)
  const primaryUnit = parentUnits?.[0];
  const father = primaryUnit?.father;
  const mother = primaryUnit?.mother;
  const hasParents = father || mother;

  // Connector styles
  const lineColor = "var(--color-tree-line)";
  const lineWidth = "2px";

  return (
    <div className="flex">
      {/* Connector from child */}
      <div className="w-6 relative flex-shrink-0">
        {/* Horizontal line to card */}
        <div
          className="absolute w-full top-1/2"
          style={{ height: lineWidth, backgroundColor: lineColor, transform: 'translateY(-50%)' }}
        />
        {/* Vertical connector line (bracket) */}
        <div
          className="absolute left-0 w-px"
          style={{
            width: lineWidth,
            backgroundColor: lineColor,
            // If first, line goes from bottom to center (50%)
            // If last, line goes from top to center (50%)
            // If middle (not supported here yet), full height
            top: isLast ? 0 : '50%',
            height: '50%',
            display: (isFirst && isLast) ? 'none' : 'block' // Hide if only child
          }}
        />
      </div>

      {/* Content Wrapper (Card + Next Connector) */}
      <div className="flex items-center">
        {/* Person Card */}
        <div className="py-1">
          <AncestorNode
            person={person}
            dbId={dbId}
            size="sm"
            onExpand={
              person.hasMoreAncestors && onExpand && !hasParents
                ? () => onExpand(person.id, lineage === 'paternal')
                : undefined
            }
            isExpanding={expandingNodes.has(`expand_${person.id}`)}
            preserveExpandFocus
            lineage={lineage}
            generation={generation}
            useLineageColors
          />
        </div>

        {/* Connector to parents and Parent Branches */}
        {hasParents && generation < generations && (
          <div className="flex items-center">
            {/* Horizontal line leaving card */}
            <div
              className="w-6 flex-shrink-0"
              style={{ height: lineWidth, backgroundColor: lineColor }}
            />

            {/* Parent Branches Container */}
            <div className="flex flex-col justify-center">
              {/* Father Branch */}
              {father && (
                <PedigreeNode
                  person={father}
                  parentUnits={primaryUnit?.fatherParentUnits}
                  dbId={dbId}
                  onExpand={onExpand}
                  expandingNodes={expandingNodes}
                  lineage="paternal"
                  generation={generation + 1}
                  generations={generations}
                  isFirst={true}
                  isLast={!mother}
                />
              )}

              {/* Mother Branch */}
              {mother && (
                <PedigreeNode
                  person={mother}
                  parentUnits={primaryUnit?.motherParentUnits}
                  dbId={dbId}
                  onExpand={onExpand}
                  expandingNodes={expandingNodes}
                  lineage="maternal"
                  generation={generation + 1}
                  generations={generations}
                  isFirst={!father}
                  isLast={true}
                />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function HorizontalPedigreeView({
  data,
  dbId,
  onExpand,
  expandingNodes = new Set(),
}: HorizontalPedigreeViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [currentZoom, setCurrentZoom] = useState(0.7);
  const [generations, setGenerations] = useState(data.maxGenerationLoaded);

  useEffect(() => {
    setGenerations(data.maxGenerationLoaded);
  }, [data.maxGenerationLoaded]);

  const { moveTo, zoomBy } = usePanZoom(containerRef, {
    min: 0.15,
    max: 2,
    onChange: ({ x, y, k }) => {
      if (contentRef.current) {
        contentRef.current.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
      }
      setCurrentZoom(k);
    },
  });

  const centerTree = useCallback(() => {
    const container = containerRef.current;
    const content = contentRef.current;
    if (!container || !content) return;

    const { width, height } = container.getBoundingClientRect();
    // Layout dimensions stay the same as the user zooms.
    const { offsetWidth, offsetHeight } = content;
    if (!offsetWidth || !offsetHeight) return;

    const scale = Math.min((width - 80) / offsetWidth, (height - 80) / offsetHeight);
    const k = Math.max(0.3, Math.min(scale, 0.9));
    const x = (width - offsetWidth * k) / 2;
    const y = (height - offsetHeight * k) / 2;
    moveTo({ x, y, k }, 300);
  }, [moveTo]);

  useEffect(() => {
    const frame = requestAnimationFrame(centerTree);
    return () => cancelAnimationFrame(frame);
  }, [centerTree]);

  // Handle expansion
  const handleExpand = useCallback(async (personId: string, isFather: boolean) => {
    if (!onExpand) return;
    const request: ExpandAncestryRequest = isFather
      ? { fatherId: personId }
      : { motherId: personId };
    await onExpand(request, `expand_${personId}`);
  }, [onExpand]);

  const hasParents = data.parentUnits && data.parentUnits.length > 0;

  return (
    <div className="h-full flex flex-col">
      {/* Controls header */}
      <TreeToolbar title={`${data.rootPerson.name} — Horizontal Pedigree`}>
        <TreeControls
          generations={generations}
          onGenerationsChange={setGenerations}
          minGenerations={2}
          maxGenerations={data.maxGenerationLoaded}
          maxGenerationsLoaded={data.maxGenerationLoaded}
          currentZoom={currentZoom}
          onZoomIn={() => zoomBy(1.3)}
          onZoomOut={() => zoomBy(0.7)}
          onResetZoom={centerTree}
        />
      </TreeToolbar>

      {/* Tree canvas */}
      <div
        ref={containerRef}
        className="min-h-0 flex-1 bg-tree-bg overflow-hidden cursor-grab active:cursor-grabbing"
      >
        <div ref={contentRef} className="p-8 inline-block min-w-min min-h-min" style={{ transformOrigin: '0 0' }}>
          <div className="flex items-center">
            {/* Root Person */}
            <div className="py-1">
               <RootPersonNode person={data.rootPerson} dbId={dbId} />
            </div>

            {/* Parents Connector */}
            {hasParents && (
               <div className="flex items-center">
                 {/* Horizontal line from Root */}
                 <div 
                   className="w-6 flex-shrink-0" 
                   style={{ height: '2px', backgroundColor: 'var(--color-tree-line)' }} 
                 />
                 
                 {/* Parents Branches */}
                 <div className="flex flex-col justify-center">
                    {data.parentUnits![0].father && (
                      <PedigreeNode 
                        person={data.parentUnits![0].father}
                        parentUnits={data.parentUnits![0].fatherParentUnits}
                        lineage="paternal"
                        generation={1}
                        generations={generations}
                        dbId={dbId}
                        onExpand={onExpand ? handleExpand : undefined}
                        expandingNodes={expandingNodes}
                        isFirst={true}
                        isLast={!data.parentUnits![0].mother}
                      />
                    )}
                    {data.parentUnits![0].mother && (
                      <PedigreeNode 
                        person={data.parentUnits![0].mother}
                        parentUnits={data.parentUnits![0].motherParentUnits}
                        lineage="maternal"
                        generation={1}
                        generations={generations}
                        dbId={dbId}
                        onExpand={onExpand ? handleExpand : undefined}
                        expandingNodes={expandingNodes}
                        isFirst={!data.parentUnits![0].father}
                        isLast={true}
                      />
                    )}
                 </div>
               </div>
            )}
          </div>
        </div>
      </div>

      {/* Footer legend */}
      <div className="px-4 py-2 bg-app-card border-t border-app-border text-xs text-app-text-muted flex items-center gap-4">
        <span>Scroll to zoom | Drag to pan</span>
        <span>|</span>
        <span className="flex items-center gap-2">
          <span className="w-3 h-3 rounded" style={{ backgroundColor: 'var(--color-male)' }} /> Male
          <span className="w-3 h-3 rounded ml-2" style={{ backgroundColor: 'var(--color-female)' }} /> Female
        </span>
        <span>|</span>
        <span>Generations loaded: {data.maxGenerationLoaded}</span>
      </div>
    </div>
  );
}
