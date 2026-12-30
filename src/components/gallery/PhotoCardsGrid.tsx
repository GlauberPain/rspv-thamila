import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { C } from "../Constants";
import { Heart, Sparkle } from "../Icons";
import {
	downloadPhoto,
	fetchAlbumPage,
	getCachedAlbumPages,
	isImageLoaded,
	markImageLoaded,
	resolveMediaUrl,
} from "../../services/galleryService";
import type {
	AlbumId,
	GalleryPageResponse,
	GalleryPhoto,
	GallerySource,
	MediaFilter,
} from "../../types/gallery";
import { DownloadIcon, PlayIcon, VideoIcon } from "./GalleryIcons";

export interface CardsScrollInfo {
	page: number;
	startPhoto: number;
	endPhoto: number;
	loadedPagesCount: number;
	scrollRatio: number;
}

interface PhotoCardsGridProps {
	album: AlbumId;
	sourceFilter: GallerySource;
	mediaFilter: MediaFilter;
	total: number;
	pageSize: number;
	totalPages: number;
	onOpenModal: (index: number) => void;
	onScrollInfoChange: (info: CardsScrollInfo) => void;
}

interface PageLayout {
	page: number;
	top: number;
	height: number;
	itemCount: number;
	startPhoto: number;
	endPhoto: number;
}

const MIN_CARD_WIDTH = 230;
const GRID_GAP = 20;
const CARD_FOOTER_HEIGHT = 0;
const CARD_BORDER_PX = 3;
const RENDER_BUFFER_PAGES = 1;
const SCROLL_ANCHOR_OFFSET = 180;
const JUMP_DEBOUNCE_MS = 110;

function PhotoCard({
	photo,
	cardHeight,
	delayMs,
	onOpenModal,
}: {
	photo: GalleryPhoto;
	cardHeight: number;
	delayMs: number;
	onOpenModal: (index: number) => void;
}) {
	const isVideo = photo.mediaType === "video";
	const resolvedUrl = resolveMediaUrl(
		isVideo ? photo.url : (photo.thumbUrl ?? photo.url),
	);
	const [loaded, setLoaded] = useState(() => isVideo || isImageLoaded(resolvedUrl));
	const [failed, setFailed] = useState(false);

	return (
		<article
			className={loaded ? "gallery-card" : "gallery-card gallery-fade-up"}
			style={{
				animationDelay: loaded ? undefined : `${delayMs}ms`,
				height: cardHeight,
				background: C.white,
				borderRadius: 18,
				border: `1.5px solid ${C.pinkLight}`,
				overflow: "hidden",
				boxShadow: "0 4px 18px rgba(153,20,33,0.06)",
				position: "relative",
			}}
		>
			<div
				role="button"
				tabIndex={0}
				onClick={() => onOpenModal(photo.index)}
				onKeyDown={(e) => {
					if (e.key === "Enter" || e.key === " ") {
						e.preventDefault();
						onOpenModal(photo.index);
					}
				}}
				aria-label={isVideo ? "Abrir vídeo" : "Abrir foto"}
				style={{
					position: "relative",
					width: "100%",
					height: "100%",
					background: C.pinkSoft,
					overflow: "hidden",
					cursor: "zoom-in",
				}}
			>
				{!loaded && !failed && (
					<div
						className="gallery-shimmer"
						style={{
							position: "absolute",
							inset: 0,
						}}
					/>
				)}

				{isVideo ? (
					<>
						<video
							src={resolvedUrl}
							muted
							playsInline
							preload="metadata"
							onError={() => setFailed(true)}
							className="gallery-card-img"
							style={{
								width: "100%",
								height: "100%",
								objectFit: "cover",
								background: "#1B0C10",
								display: "block",
								transition: "transform 0.45s cubic-bezier(0.22, 1, 0.36, 1)",
							}}
						/>
						<div
							style={{
								position: "absolute",
								inset: 0,
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
								background: "rgba(18, 8, 11, 0.2)",
								pointerEvents: "none",
							}}
						>
							<div
								style={{
									width: 50,
									height: 50,
									borderRadius: "50%",
									background: "rgba(153, 20, 33, 0.88)",
									color: C.white,
									display: "flex",
									alignItems: "center",
									justifyContent: "center",
									boxShadow: "0 8px 24px rgba(0,0,0,0.32)",
								}}
							>
								<PlayIcon size={20} />
							</div>
						</div>
					</>
				) : failed ? (
					<div
						style={{
							position: "absolute",
							inset: 0,
							display: "flex",
							alignItems: "center",
							justifyContent: "center",
							padding: 16,
							color: C.muted2,
							fontFamily: "system-ui, sans-serif",
							fontSize: 12,
							textAlign: "center",
						}}
					>
						Erro ao carregar
					</div>
				) : (
					<img
						src={resolvedUrl}
						alt=""
						loading="lazy"
						decoding="async"
						onLoad={() => {
							markImageLoaded(resolvedUrl);
							setLoaded(true);
						}}
						onError={() => setFailed(true)}
						className="gallery-card-img"
						style={{
							width: "100%",
							height: "100%",
							objectFit: "cover",
							objectPosition: "center 20%",
							opacity: loaded ? 1 : 0,
							transition:
								"opacity 0.35s ease, transform 0.45s cubic-bezier(0.22, 1, 0.36, 1)",
							display: "block",
						}}
					/>
				)}

				{/* Minimal guest/video badge only when applicable */}
				{(photo.source === "guest" || isVideo) && (
					<div
						style={{
							position: "absolute",
							top: 10,
							left: 10,
							display: "flex",
							gap: 5,
							pointerEvents: "none",
						}}
					>
						{photo.source === "guest" && (
							<span
								style={{
									fontFamily: "system-ui, sans-serif",
									fontSize: 10,
									fontWeight: 700,
									color: C.white,
									background: "rgba(50, 123, 100, 0.9)",
									padding: "4px 8px",
									borderRadius: 999,
								}}
							>
								Convidado
							</span>
						)}
						{isVideo && (
							<span
								style={{
									display: "inline-flex",
									alignItems: "center",
									gap: 4,
									fontFamily: "system-ui, sans-serif",
									fontSize: 10,
									fontWeight: 700,
									color: C.white,
									background: "rgba(153, 20, 33, 0.9)",
									padding: "4px 8px",
									borderRadius: 999,
								}}
							>
								<VideoIcon size={11} />
								Vídeo
							</span>
						)}
					</div>
				)}

				{/* Floating circular Download icon button */}
				<button
					type="button"
					onClick={(e) => {
						e.stopPropagation();
						downloadPhoto(photo);
					}}
					aria-label="Baixar"
					title="Baixar"
					style={{
						position: "absolute",
						bottom: 10,
						right: 10,
						width: 36,
						height: 36,
						padding: 0,
						borderRadius: "50%",
						border: "1px solid rgba(255,255,255,0.26)",
						background: "rgba(18, 8, 11, 0.62)",
						backdropFilter: "blur(8px)",
						WebkitBackdropFilter: "blur(8px)",
						color: C.white,
						display: "flex",
						alignItems: "center",
						justifyContent: "center",
						cursor: "pointer",
						boxShadow: "0 4px 12px rgba(0,0,0,0.25)",
						transition: "background 0.16s ease, transform 0.16s ease",
					}}
					onMouseEnter={(e) => {
						e.currentTarget.style.background = C.red;
						e.currentTarget.style.transform = "scale(1.08)";
					}}
					onMouseLeave={(e) => {
						e.currentTarget.style.background = "rgba(18, 8, 11, 0.62)";
						e.currentTarget.style.transform = "scale(1)";
					}}
				>
					<DownloadIcon size={16} />
				</button>
			</div>
		</article>
	);
}

function SkeletonCard({ cardHeight }: { cardHeight: number }) {
	return (
		<div
			className="gallery-shimmer"
			style={{
				height: cardHeight,
				borderRadius: 18,
				border: `1.5px solid ${C.pinkLight}`,
				overflow: "hidden",
			}}
		/>
	);
}

export function PhotoCardsGrid({
	album,
	sourceFilter,
	mediaFilter,
	total,
	pageSize,
	totalPages,
	onOpenModal,
	onScrollInfoChange,
}: PhotoCardsGridProps) {
	const [containerWidth, setContainerWidth] = useState<number>(() =>
		Math.min(1220, Math.max(280, window.innerWidth - 48)),
	);
	const [activePage, setActivePage] = useState(1);
	const [loadedPages, setLoadedPages] = useState<Record<number, GalleryPageResponse>>(() =>
		getCachedAlbumPages(album, "all", sourceFilter, mediaFilter),
	);
	const [failedPages, setFailedPages] = useState<Record<number, boolean>>({});

	const gridContainerRef = useRef<HTMLDivElement | null>(null);
	const loadedPagesRef = useRef<Record<number, GalleryPageResponse>>({});
	const inFlightRef = useRef<Set<number>>(new Set());
	const prevActivePageRef = useRef(1);
	const onScrollInfoChangeRef = useRef(onScrollInfoChange);

	useEffect(() => {
		onScrollInfoChangeRef.current = onScrollInfoChange;
	}, [onScrollInfoChange]);

	useEffect(() => {
		loadedPagesRef.current = loadedPages;
	}, [loadedPages]);

	useEffect(() => {
		const el = gridContainerRef.current;
		if (!el) return;

		const observer = new ResizeObserver((entries) => {
			const width = entries[0]?.contentRect.width;
			if (width && width > 0) {
				setContainerWidth((prev) => (Math.abs(prev - width) >= 1 ? width : prev));
			}
		});

		observer.observe(el);
		return () => observer.disconnect();
	}, []);

	const { cols, cardHeight, pageLayouts, totalHeight } = useMemo(() => {
		const computedCols = Math.max(
			1,
			Math.floor((containerWidth + GRID_GAP) / (MIN_CARD_WIDTH + GRID_GAP)),
		);
		const computedCardWidth =
			(containerWidth - (computedCols - 1) * GRID_GAP) / computedCols;
		const computedCardHeight =
			computedCardWidth + CARD_FOOTER_HEIGHT + CARD_BORDER_PX;

		const layouts: PageLayout[] = [];
		let cursorTop = 0;

		for (let page = 1; page <= totalPages; page += 1) {
			const startPhoto = (page - 1) * pageSize + 1;
			const endPhoto = Math.min(total, page * pageSize);
			const itemCount = Math.max(0, endPhoto - startPhoto + 1);
			const rows = Math.ceil(itemCount / computedCols);
			const gridHeight =
				rows * computedCardHeight + Math.max(0, rows - 1) * GRID_GAP;
			const slotHeight = gridHeight + GRID_GAP;

			layouts.push({
				page,
				top: cursorTop,
				height: slotHeight,
				itemCount,
				startPhoto,
				endPhoto,
			});
			cursorTop += slotHeight;
		}

		return {
			cols: computedCols,
			cardHeight: computedCardHeight,
			pageLayouts: layouts,
			totalHeight: cursorTop,
		};
	}, [containerWidth, pageSize, total, totalPages]);

	const fetchSinglePage = useCallback(
		(targetPage: number, forceRetry = false) => {
			if (targetPage < 1 || targetPage > totalPages) return;
			if (!forceRetry && loadedPagesRef.current[targetPage]) return;
			if (inFlightRef.current.has(targetPage)) return;

			inFlightRef.current.add(targetPage);

			fetchAlbumPage(album, targetPage, "all", sourceFilter, mediaFilter)
				.then((pageData) => {
					loadedPagesRef.current = {
						...loadedPagesRef.current,
						[targetPage]: pageData,
					};
					setLoadedPages((prev) => ({
						...prev,
						[targetPage]: pageData,
					}));
					setFailedPages((prev) => {
						if (!prev[targetPage]) return prev;
						const next = { ...prev };
						delete next[targetPage];
						return next;
					});
				})
				.catch((err) => {
					console.error(err);
					setFailedPages((prev) => ({
						...prev,
						[targetPage]: true,
					}));
				})
				.finally(() => {
					inFlightRef.current.delete(targetPage);
				});
		},
		[album, mediaFilter, sourceFilter, totalPages],
	);

	useEffect(() => {
		if (totalPages === 0 || pageLayouts.length === 0) return;

		let rafId: number | null = null;

		const computeFromScroll = () => {
			rafId = null;
			const gridEl = gridContainerRef.current;
			if (!gridEl) return;

			const gridTop = gridEl.getBoundingClientRect().top + window.scrollY;
			const rawOffset = window.scrollY + SCROLL_ANCHOR_OFFSET - gridTop;
			const clampedOffset = Math.min(Math.max(0, rawOffset), Math.max(0, totalHeight - 1));

			let matchedLayout = pageLayouts[0];
			if (clampedOffset >= totalHeight - 1) {
				matchedLayout = pageLayouts[pageLayouts.length - 1];
			} else {
				for (const layout of pageLayouts) {
					if (
						clampedOffset >= layout.top &&
						clampedOffset < layout.top + layout.height
					) {
						matchedLayout = layout;
						break;
					}
				}
			}

			const scrollableSpan = Math.max(1, totalHeight - window.innerHeight + 220);
			const scrollRatio = Math.min(
				1,
				Math.max(0, (window.scrollY - gridTop) / scrollableSpan),
			);

			setActivePage((prev) => (prev === matchedLayout.page ? prev : matchedLayout.page));

			onScrollInfoChangeRef.current({
				page: matchedLayout.page,
				startPhoto: matchedLayout.startPhoto,
				endPhoto: matchedLayout.endPhoto,
				loadedPagesCount: Object.keys(loadedPagesRef.current).length,
				scrollRatio,
			});
		};

		const scheduleUpdate = () => {
			if (rafId !== null) return;
			rafId = window.requestAnimationFrame(computeFromScroll);
		};

		scheduleUpdate();
		window.addEventListener("scroll", scheduleUpdate, { passive: true });
		window.addEventListener("resize", scheduleUpdate, { passive: true });

		return () => {
			if (rafId !== null) window.cancelAnimationFrame(rafId);
			window.removeEventListener("scroll", scheduleUpdate);
			window.removeEventListener("resize", scheduleUpdate);
		};
	}, [pageLayouts, totalHeight, totalPages]);

	useEffect(() => {
		if (totalPages === 0) return;

		const isJump = Math.abs(activePage - prevActivePageRef.current) > 1;
		prevActivePageRef.current = activePage;

		const delayMs = isJump ? JUMP_DEBOUNCE_MS : 0;
		const targetPages = [activePage, activePage + 1, activePage - 1].filter(
			(page) => page >= 1 && page <= totalPages,
		);

		const timer = window.setTimeout(() => {
			for (const page of targetPages) {
				fetchSinglePage(page);
			}
		}, delayMs);

		return () => window.clearTimeout(timer);
	}, [activePage, fetchSinglePage, totalPages]);

	const loadedPagesCount = Object.keys(loadedPages).length;
	useEffect(() => {
		const layout = pageLayouts[activePage - 1];
		if (!layout) return;

		const gridEl = gridContainerRef.current;
		let scrollRatio = 0;
		if (gridEl) {
			const gridTop = gridEl.getBoundingClientRect().top + window.scrollY;
			const scrollableSpan = Math.max(1, totalHeight - window.innerHeight + 220);
			scrollRatio = Math.min(
				1,
				Math.max(0, (window.scrollY - gridTop) / scrollableSpan),
			);
		}

		onScrollInfoChangeRef.current({
			page: layout.page,
			startPhoto: layout.startPhoto,
			endPhoto: layout.endPhoto,
			loadedPagesCount,
			scrollRatio,
		});
	}, [activePage, loadedPagesCount, pageLayouts, totalHeight]);

	return (
		<div style={{ maxWidth: 1220, margin: "0 auto" }}>
			<div
				ref={gridContainerRef}
				style={{
					position: "relative",
					width: "100%",
				}}
			>
				{pageLayouts.map((layout) => {
					const pageData = loadedPages[layout.page];
					const isMounted =
						Boolean(pageData) ||
						Math.abs(layout.page - activePage) <= RENDER_BUFFER_PAGES;

					if (!isMounted) {
						return (
							<div
								key={layout.page}
								data-page={layout.page}
								aria-hidden="true"
								style={{ height: layout.height }}
							/>
						);
					}

					const hasError = Boolean(failedPages[layout.page]);

					return (
						<section
							key={layout.page}
							data-page={layout.page}
							style={{
								height: layout.height,
								overflow: "hidden",
								contentVisibility: "auto",
								containIntrinsicSize: `auto ${layout.height}px`,
							}}
						>
							{hasError ? (
								<div
									style={{
										height: layout.height - GRID_GAP,
										borderRadius: 18,
										border: `1.5px dashed ${C.pink}`,
										background: C.white,
										display: "flex",
										flexDirection: "column",
										alignItems: "center",
										justifyContent: "center",
										gap: 12,
										padding: 24,
										textAlign: "center",
									}}
								>
									<button
										type="button"
										onClick={() => fetchSinglePage(layout.page, true)}
										style={{
											padding: "10px 22px",
											borderRadius: 999,
											border: "none",
											background: C.red,
											color: C.white,
											fontFamily: "'Bree Serif', serif",
											fontSize: 14,
											cursor: "pointer",
										}}
									>
										Tentar novamente
									</button>
								</div>
							) : (
								<div
									style={{
										display: "grid",
										gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
										gap: GRID_GAP,
									}}
								>
									{pageData
										? pageData.items.map((photo, idx) => (
											<PhotoCard
												key={photo.id}
												photo={photo}
												cardHeight={cardHeight}
												delayMs={(idx % pageSize) * 28}
												onOpenModal={onOpenModal}
											/>
										))
										: Array.from({ length: layout.itemCount }, (_, i) => (
											<SkeletonCard
												key={`sk-${layout.page}-${i}`}
												cardHeight={cardHeight}
											/>
										))}
								</div>
							)}
						</section>
					);
				})}
			</div>

			{/* Subtle decorative ending */}
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					gap: 10,
					padding: "20px 0 36px",
				}}
			>
				<Sparkle size={14} color={C.pink} />
				<Heart size={15} color={C.red} />
				<Sparkle size={14} color={C.pink} />
			</div>
		</div>
	);
}
