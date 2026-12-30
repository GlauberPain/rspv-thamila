import { useCallback, useEffect, useRef, useState } from "react";
import { C } from "../Constants";
import {
	fetchGalleryIndex,
	invalidateGalleryCache,
} from "../../services/galleryService";
import type {
	AdminUser,
	AlbumId,
	GalleryIndexResponse,
	GalleryScope,
	GallerySource,
	GalleryViewMode,
	MediaFilter,
} from "../../types/gallery";
import { AdminModerationModal } from "./AdminModerationModal";
import { BackToTopButton } from "./BackToTopButton";
import { EmptyAlbumState } from "./EmptyAlbumState";
import {
	CarouselIcon,
	GoogleLogoIcon,
	GridIcon,
	UploadIcon,
} from "./GalleryIcons";
import { GuestUploadModal } from "./GuestUploadModal";
import { PhotoCardsGrid } from "./PhotoCardsGrid";
import type { CardsScrollInfo } from "./PhotoCardsGrid";
import { PhotoCarousel } from "./PhotoCarousel";
import { PhotoModal } from "./PhotoModal";

type ScrollStage = "welcome" | "carousel" | "cards";

const ALBUM_TABS: readonly { id: AlbumId; label: string }[] = [
	{ id: "festa", label: "Festa" },
	{ id: "colacao", label: "Colação" },
];

const TRANSITION_COOLDOWN_MS = 850;
const FRESH_GESTURE_GAP_MS = 180;
const CARDS_TOP_DWELL_MS = 220;
const TOUCH_SWIPE_THRESHOLD_PX = 42;

export interface GallerySectionProps {
	adminSession: { user: AdminUser; pendingCount: number } | null;
	externalRefreshKey: number;
	onOpenAdminPage: () => void;
	onAdminLoginSuccess: (admin: AdminUser, pendingCount: number) => void;
	onRefreshAdminPending: () => void;
}

export function GallerySection({
	adminSession,
	externalRefreshKey,
	onOpenAdminPage,
	onAdminLoginSuccess,
	onRefreshAdminPending,
}: GallerySectionProps) {
	const [indexData, setIndexData] = useState<GalleryIndexResponse | null>(null);
	const [indexError, setIndexError] = useState<string | null>(null);
	const [galleryRevision, setGalleryRevision] = useState(0);

	const [activeTab, setActiveTab] = useState<AlbumId>("festa");
	const [stage, setStage] = useState<ScrollStage>("welcome");
	const [sourceFilter, setSourceFilter] = useState<GallerySource>("all");
	const [mediaFilter, setMediaFilter] = useState<MediaFilter>("all");
	const [carouselIndexByAlbum, setCarouselIndexByAlbum] = useState<Record<AlbumId, number>>({
		festa: 0,
		colacao: 0,
	});
	const [carouselDirection, setCarouselDirection] = useState<"next" | "prev" | "jump">("jump");
	const [modalState, setModalState] = useState<{ index: number; scope: GalleryScope } | null>(null);
	const [showUploadModal, setShowUploadModal] = useState(false);
	const [showAdminModal, setShowAdminModal] = useState(false);
	const [cardsProgress, setCardsProgress] = useState<CardsScrollInfo>({
		page: 1,
		startPhoto: 1,
		endPhoto: 12,
		loadedPagesCount: 0,
		scrollRatio: 0,
	});

	const galleryRef = useRef<HTMLDivElement | null>(null);
	const stageRef = useRef<ScrollStage>("welcome");
	const transitionLockUntilRef = useRef(0);
	const reachedCardsTopAtRef = useRef(0);
	const lastWheelAtRef = useRef(0);
	const touchStartRef = useRef<{ x: number; y: number } | null>(null);

	useEffect(() => {
		stageRef.current = stage;
	}, [stage]);

	const lockTransition = useCallback((durationMs = TRANSITION_COOLDOWN_MS) => {
		transitionLockUntilRef.current = Date.now() + durationMs;
	}, []);

	const refreshGalleryIndex = useCallback((force = false) => {
		if (force) {
			invalidateGalleryCache();
		}
		fetchGalleryIndex(force)
			.then((data) => {
				setIndexData(data);
				setIndexError(null);
				if (force) {
					setGalleryRevision((prev) => prev + 1);
				}
			})
			.catch((err) => {
				console.error(err);
				setIndexError("Não foi possível carregar os álbuns de fotos.");
			});
	}, []);

	useEffect(() => {
		const timer = window.setTimeout(() => {
			refreshGalleryIndex(externalRefreshKey > 0);
		}, 0);
		return () => window.clearTimeout(timer);
	}, [externalRefreshKey, refreshGalleryIndex]);

	const activeAlbumMeta = indexData?.albums[activeTab] ?? null;
	const activeHighlightsTotal = activeAlbumMeta?.highlightsTotal ?? activeAlbumMeta?.total ?? 0;
	const activeCarouselIndex =
		activeHighlightsTotal > 0
			? Math.min(carouselIndexByAlbum[activeTab], activeHighlightsTotal - 1)
			: 0;

	const filteredTotal = activeAlbumMeta
		? sourceFilter === "official"
			? mediaFilter === "video"
				? 0
				: activeAlbumMeta.officialTotal
			: sourceFilter === "guest"
				? mediaFilter === "image"
					? activeAlbumMeta.guestPhotosTotal
					: mediaFilter === "video"
						? activeAlbumMeta.guestVideosTotal
						: activeAlbumMeta.guestTotal
				: mediaFilter === "image"
					? activeAlbumMeta.officialTotal + activeAlbumMeta.guestPhotosTotal
					: mediaFilter === "video"
						? activeAlbumMeta.guestVideosTotal
						: activeAlbumMeta.total
		: 0;

	const filteredTotalPages =
		activeAlbumMeta && filteredTotal > 0
			? Math.ceil(filteredTotal / activeAlbumMeta.pageSize)
			: 0;

	const hasPhotos = (activeAlbumMeta?.total ?? 0) > 0;
	const isFiltered = sourceFilter !== "all" || mediaFilter !== "all";
	const effectiveViewMode: GalleryViewMode =
		isFiltered || stage === "cards" ? "cards" : "carousel";

	const scrollToGalleryTop = useCallback(() => {
		const el = galleryRef.current;
		if (!el) return;
		const top = el.getBoundingClientRect().top + window.scrollY;
		window.scrollTo({ top: Math.max(0, top - 2), behavior: "smooth" });
	}, []);

	const goToWelcome = useCallback(() => {
		lockTransition(900);
		reachedCardsTopAtRef.current = 0;
		setSourceFilter("all");
		setMediaFilter("all");
		setStage("welcome");
		window.scrollTo({ top: 0, behavior: "smooth" });
	}, [lockTransition]);

	const goToCarousel = useCallback(() => {
		lockTransition(TRANSITION_COOLDOWN_MS);
		reachedCardsTopAtRef.current = 0;
		setSourceFilter("all");
		setMediaFilter("all");
		setStage("carousel");
		window.requestAnimationFrame(() => {
			scrollToGalleryTop();
		});
	}, [lockTransition, scrollToGalleryTop]);

	const goToCards = useCallback(() => {
		lockTransition(TRANSITION_COOLDOWN_MS);
		reachedCardsTopAtRef.current = Date.now();
		setStage("cards");
		window.requestAnimationFrame(() => {
			scrollToGalleryTop();
		});
	}, [lockTransition, scrollToGalleryTop]);

	const handleToggleViewMode = useCallback(() => {
		if (effectiveViewMode === "carousel") {
			goToCards();
		} else {
			goToCarousel();
		}
	}, [effectiveViewMode, goToCards, goToCarousel]);

	// Controle de scroll em 3 etapas: Welcome -> Carrossel -> Cards (scroll livre)
	useEffect(() => {
		const anyModalOpen = modalState !== null || showUploadModal || showAdminModal;
		if (anyModalOpen) return;

		function handleWheel(event: WheelEvent) {
			if (event.ctrlKey) return;
			if (Math.abs(event.deltaY) < 8) return;

			const now = Date.now();
			const isFreshGesture = now - lastWheelAtRef.current >= FRESH_GESTURE_GAP_MS;
			lastWheelAtRef.current = now;

			const locked = now < transitionLockUntilRef.current;
			const currentStage = stageRef.current;

			if (currentStage === "welcome") {
				if (event.deltaY > 0) {
					event.preventDefault();
					if (!locked) goToCarousel();
				} else if (locked) {
					event.preventDefault();
				}
				return;
			}

			if (currentStage === "carousel") {
				event.preventDefault();
				if (locked) return;
				if (event.deltaY > 0 && hasPhotos) {
					goToCards();
				} else if (event.deltaY < 0) {
					goToWelcome();
				}
				return;
			}

			// currentStage === "cards": scroll normal, exceto ao voltar ao início e rolar para cima
			if (locked) {
				event.preventDefault();
				return;
			}

			const el = galleryRef.current;
			if (!el) return;
			const rect = el.getBoundingClientRect();

			if (event.deltaY < 0 && rect.top >= -12) {
				const atTopLongEnough =
					reachedCardsTopAtRef.current > 0 &&
					(now - reachedCardsTopAtRef.current >= CARDS_TOP_DWELL_MS || isFreshGesture);
				if (atTopLongEnough) {
					event.preventDefault();
					goToCarousel();
				}
			}
		}

		function handleTouchStart(event: TouchEvent) {
			const touch = event.touches[0];
			if (!touch) return;
			touchStartRef.current = { x: touch.clientX, y: touch.clientY };
		}

		function handleTouchEnd(event: TouchEvent) {
			const start = touchStartRef.current;
			touchStartRef.current = null;
			const touch = event.changedTouches[0];
			if (!start || !touch) return;

			const dx = touch.clientX - start.x;
			const dy = touch.clientY - start.y;
			// Ignora gestos horizontais (usados para trocar fotos no carrossel)
			if (Math.abs(dx) > Math.abs(dy)) return;
			if (Math.abs(dy) < TOUCH_SWIPE_THRESHOLD_PX) return;

			const now = Date.now();
			if (now < transitionLockUntilRef.current) return;

			const currentStage = stageRef.current;
			if (currentStage === "welcome" && dy < 0) {
				goToCarousel();
			} else if (currentStage === "carousel") {
				if (dy < 0 && hasPhotos) goToCards();
				else if (dy > 0) goToWelcome();
			} else if (currentStage === "cards" && dy > 0) {
				const rect = galleryRef.current?.getBoundingClientRect();
				if (rect && rect.top >= -12) {
					goToCarousel();
				}
			}
		}

		function handleScroll() {
			const el = galleryRef.current;
			if (!el) return;
			const rect = el.getBoundingClientRect();
			const currentStage = stageRef.current;

			if (currentStage === "cards") {
				if (rect.top < -24) {
					reachedCardsTopAtRef.current = 0;
				} else if (rect.top >= -12 && reachedCardsTopAtRef.current === 0) {
					reachedCardsTopAtRef.current = Date.now();
				}

				if (
					window.scrollY <= 8 &&
					Date.now() >= transitionLockUntilRef.current &&
					!isFiltered
				) {
					setStage("welcome");
				}
			}
		}

		window.addEventListener("wheel", handleWheel, { passive: false });
		window.addEventListener("touchstart", handleTouchStart, { passive: true });
		window.addEventListener("touchend", handleTouchEnd, { passive: true });
		window.addEventListener("scroll", handleScroll, { passive: true });

		return () => {
			window.removeEventListener("wheel", handleWheel);
			window.removeEventListener("touchstart", handleTouchStart);
			window.removeEventListener("touchend", handleTouchEnd);
			window.removeEventListener("scroll", handleScroll);
		};
	}, [
		goToCards,
		goToCarousel,
		goToWelcome,
		hasPhotos,
		isFiltered,
		modalState,
		showAdminModal,
		showUploadModal,
	]);

	function handleSelectTab(tabId: AlbumId) {
		if (tabId === activeTab) return;
		lockTransition(TRANSITION_COOLDOWN_MS);
		reachedCardsTopAtRef.current = 0;
		setActiveTab(tabId);
		setStage("carousel");
		setSourceFilter("all");
		setMediaFilter("all");
		setModalState(null);
		setCardsProgress({
			page: 1,
			startPhoto: 1,
			endPhoto: indexData?.pageSize ?? 12,
			loadedPagesCount: 0,
			scrollRatio: 0,
		});
		setCarouselDirection("jump");
		window.requestAnimationFrame(() => {
			scrollToGalleryTop();
		});
	}

	function handleSelectSource(nextSource: GallerySource) {
		setSourceFilter(nextSource);
		if (nextSource !== "all") {
			reachedCardsTopAtRef.current = 0;
			setStage("cards");
		}
		if (nextSource === "official") {
			setMediaFilter("all");
		}
		setCardsProgress({
			page: 1,
			startPhoto: 1,
			endPhoto: indexData?.pageSize ?? 12,
			loadedPagesCount: 0,
			scrollRatio: 0,
		});
	}

	function handleSelectMedia(nextMedia: MediaFilter) {
		setMediaFilter(nextMedia);
		if (nextMedia !== "all") {
			reachedCardsTopAtRef.current = 0;
			setStage("cards");
		}
		setCardsProgress({
			page: 1,
			startPhoto: 1,
			endPhoto: indexData?.pageSize ?? 12,
			loadedPagesCount: 0,
			scrollRatio: 0,
		});
	}

	const handleCarouselIndexChange = useCallback(
		(nextIndex: number, direction: "next" | "prev" | "jump") => {
			setCarouselDirection(direction);
			setCarouselIndexByAlbum((prev) => ({
				...prev,
				[activeTab]: nextIndex,
			}));
		},
		[activeTab],
	);

	const handleModalIndexChange = useCallback(
		(nextIndex: number) => {
			setModalState((prev) => (prev ? { ...prev, index: nextIndex } : prev));
			if (modalState?.scope === "highlights") {
				setCarouselIndexByAlbum((prev) => ({
					...prev,
					[activeTab]: nextIndex,
				}));
			}
		},
		[activeTab, modalState?.scope],
	);

	const handleScrollInfoChange = useCallback((info: CardsScrollInfo) => {
		setCardsProgress((prev) =>
			prev.page === info.page &&
			prev.startPhoto === info.startPhoto &&
			prev.endPhoto === info.endPhoto &&
			prev.loadedPagesCount === info.loadedPagesCount &&
			Math.abs(prev.scrollRatio - info.scrollRatio) < 0.005
				? prev
				: info,
		);
	}, []);

	return (
		<div
			ref={galleryRef}
			style={{
				background: C.blush,
				minHeight: "75vh",
				position: "relative",
			}}
		>
			{/* Floating top-right Google Login / Moderation Page button */}
			<button
				type="button"
				onClick={() => {
					if (adminSession) {
						onOpenAdminPage();
					} else {
						setShowAdminModal(true);
					}
				}}
				aria-label={
					adminSession
						? `Ir para pendentes de moderação (${adminSession.pendingCount})`
						: "Login do administrador"
				}
				title={
					adminSession
						? `Pendentes de moderação (${adminSession.pendingCount})`
						: "Entrar com Google (Admin)"
				}
				style={{
					position: "fixed",
					top: 17,
					right: 20,
					zIndex: 55,
					width: 44,
					height: 44,
					padding: 0,
					borderRadius: "50%",
					border: `2px solid ${adminSession ? C.sage : C.pinkLight}`,
					background: C.white,
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					cursor: "pointer",
					boxShadow: "0 6px 20px rgba(153,20,33,0.14), 0 2px 6px rgba(0,0,0,0.08)",
					transition: "transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.2s ease, border-color 0.2s ease",
				}}
				onMouseEnter={(e) => {
					e.currentTarget.style.transform = "scale(1.07)";
					e.currentTarget.style.borderColor = adminSession ? C.sage : C.pink;
					e.currentTarget.style.boxShadow = "0 10px 26px rgba(153,20,33,0.22), 0 3px 10px rgba(0,0,0,0.12)";
				}}
				onMouseLeave={(e) => {
					e.currentTarget.style.transform = "scale(1)";
					e.currentTarget.style.borderColor = adminSession ? C.sage : C.pinkLight;
					e.currentTarget.style.boxShadow = "0 6px 20px rgba(153,20,33,0.14), 0 2px 6px rgba(0,0,0,0.08)";
				}}
			>
				{adminSession?.user.picture ? (
					<img
						src={adminSession.user.picture}
						alt={adminSession.user.name}
						style={{
							width: "100%",
							height: "100%",
							borderRadius: "50%",
							objectFit: "cover",
							display: "block",
						}}
					/>
				) : (
					<GoogleLogoIcon size={20} />
				)}

				{adminSession && adminSession.pendingCount > 0 && (
					<span
						style={{
							position: "absolute",
							top: -5,
							right: -5,
							minWidth: 20,
							height: 20,
							padding: "0 5px",
							borderRadius: 999,
							background: C.red,
							color: C.white,
							border: `2px solid ${C.white}`,
							fontFamily: "system-ui, sans-serif",
							fontSize: 10.5,
							fontWeight: 700,
							display: "flex",
							alignItems: "center",
							justifyContent: "center",
							lineHeight: 1,
						}}
					>
						{adminSession.pendingCount > 99 ? "99+" : adminSession.pendingCount}
					</span>
				)}
			</button>

			{/* Sticky Top Toolbar */}
			<div
				style={{
					position: "sticky",
					top: 0,
					zIndex: 30,
					background: "rgba(255, 255, 255, 0.94)",
					backdropFilter: "blur(12px)",
					WebkitBackdropFilter: "blur(12px)",
					borderTop: `1px solid ${C.pinkLight}`,
					borderBottom: `1px solid ${C.pinkLight}`,
					boxShadow: "0 4px 20px rgba(153,20,33,0.06)",
				}}
			>
				<div
					style={{
						maxWidth: 1220,
						margin: "0 auto",
						padding: "14px 80px 12px clamp(16px, 4vw, 32px)",
						display: "flex",
						flexDirection: "column",
						gap: 10,
					}}
				>
					{/* Row 1: Album tabs + Upload + Admin + View toggle */}
					<div
						style={{
							display: "flex",
							alignItems: "center",
							justifyContent: "space-between",
							gap: 10,
							flexWrap: "wrap",
						}}
					>
						{/* Tabs: Festa & Colação */}
						<div
							role="tablist"
							aria-label="Álbuns da formatura"
							style={{
								display: "inline-flex",
								alignItems: "center",
								gap: 8,
								background: C.blush,
								padding: 5,
								borderRadius: 999,
								border: `1.5px solid ${C.pinkLight}`,
							}}
						>
							{ALBUM_TABS.map((tab) => {
								const meta = indexData?.albums[tab.id];
								const isActive = activeTab === tab.id;
								const countText = meta
									? meta.total > 0
										? String(meta.total)
										: "Em breve"
									: "...";

								return (
									<button
										key={tab.id}
										type="button"
										role="tab"
										aria-selected={isActive}
										onClick={() => handleSelectTab(tab.id)}
										style={{
											display: "inline-flex",
											alignItems: "center",
											gap: 8,
											padding: "8px 16px",
											borderRadius: 999,
											border: "none",
											background: isActive ? C.red : "transparent",
											color: isActive ? C.white : C.black,
											fontFamily: "'Bree Serif', serif",
											fontSize: 15,
											cursor: "pointer",
											boxShadow: isActive
												? "0 4px 14px rgba(153,20,33,0.28)"
												: "none",
											transition: "all 0.2s ease",
										}}
									>
										<span>{tab.label}</span>
										<span
											style={{
												fontFamily: "system-ui, sans-serif",
												fontSize: 11,
												fontWeight: 600,
												padding: "2px 8px",
												borderRadius: 999,
												background: isActive
													? "rgba(255,255,255,0.22)"
													: C.pinkLight,
												color: isActive ? C.white : C.red,
												whiteSpace: "nowrap",
											}}
										>
											{countText}
										</span>
									</button>
								);
							})}
						</div>

						{/* Right actions */}
						<div
							style={{
								display: "flex",
								alignItems: "center",
								gap: 8,
								flexWrap: "wrap",
							}}
						>
							<button
								type="button"
								onClick={() => setShowUploadModal(true)}
								style={{
									display: "inline-flex",
									alignItems: "center",
									gap: 7,
									height: 44,
									boxSizing: "border-box",
									padding: "0 16px",
									borderRadius: 999,
									border: `2px solid ${C.sage}`,
									background: C.sage,
									color: C.white,
									fontFamily: "'Bree Serif', serif",
									fontSize: 13.5,
									cursor: "pointer",
									boxShadow: "0 4px 14px rgba(50,123,100,0.24)",
									transition: "opacity 0.16s ease",
								}}
							>
								<UploadIcon size={15} />
								<span>Enviar foto/vídeo</span>
							</button>

							{hasPhotos && (
								<button
									type="button"
									onClick={handleToggleViewMode}
									aria-label={
										effectiveViewMode === "carousel"
											? "Mudar visualização para cards"
											: "Mudar visualização para carrossel"
									}
									style={{
										display: "inline-flex",
										alignItems: "center",
										gap: 7,
										height: 44,
										boxSizing: "border-box",
										padding: "0 16px",
										borderRadius: 999,
										border: `2px solid ${C.red}`,
										background: C.white,
										color: C.red,
										fontFamily: "'Bree Serif', serif",
										fontSize: 13.5,
										cursor: "pointer",
										transition: "all 0.18s ease",
									}}
									onMouseEnter={(e) => {
										e.currentTarget.style.background = C.red;
										e.currentTarget.style.color = C.white;
									}}
									onMouseLeave={(e) => {
										e.currentTarget.style.background = C.white;
										e.currentTarget.style.color = C.red;
									}}
								>
									{effectiveViewMode === "carousel" ? (
										<>
											<GridIcon size={15} />
											<span>Ver em Cards</span>
										</>
									) : (
										<>
											<CarouselIcon size={15} />
											<span>Ver em Carrossel</span>
										</>
									)}
								</button>
							)}
						</div>
					</div>

					{/* Row 2: Public Filters (Oficiais / Convidados / Mídia) + Status Pill */}
					{hasPhotos && activeAlbumMeta && (
						<div
							style={{
								display: "flex",
								alignItems: "center",
								justifyContent: "space-between",
								gap: 10,
								flexWrap: "wrap",
								paddingTop: 2,
							}}
						>
							<div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
								{(
									[
										{ id: "all", label: `Todas (${activeAlbumMeta.total})` },
										{ id: "official", label: `Oficiais (${activeAlbumMeta.officialTotal})` },
										{ id: "guest", label: `Convidados (${activeAlbumMeta.guestTotal})` },
									] as const
								).map((opt) => {
									const active = sourceFilter === opt.id;
									return (
										<button
											key={opt.id}
											type="button"
											onClick={() => handleSelectSource(opt.id)}
											style={{
												padding: "5px 12px",
												borderRadius: 999,
												border: `1px solid ${active ? C.red : C.pinkLight}`,
												background: active ? C.pinkSoft : C.white,
												color: active ? C.red : C.muted1,
												fontFamily: "system-ui, sans-serif",
												fontSize: 12,
												fontWeight: active ? 700 : 500,
												cursor: "pointer",
												transition: "all 0.16s ease",
											}}
										>
											{opt.label}
										</button>
									);
								})}

								{(activeAlbumMeta.guestVideosTotal > 0 || sourceFilter === "guest") && (
									<div
										style={{
											display: "inline-flex",
											gap: 4,
											marginLeft: 6,
											paddingLeft: 8,
											borderLeft: `1px solid ${C.pinkLight}`,
										}}
									>
										{(
											[
												{ id: "all", label: "Tudo" },
												{ id: "image", label: "Fotos" },
												{ id: "video", label: `Vídeos (${activeAlbumMeta.guestVideosTotal})` },
											] as const
										).map((opt) => {
											const active = mediaFilter === opt.id;
											return (
												<button
													key={opt.id}
													type="button"
													onClick={() => handleSelectMedia(opt.id)}
													style={{
														padding: "5px 11px",
														borderRadius: 999,
														border: `1px solid ${active ? C.sage : C.pinkLight}`,
														background: active ? "#EAF6F1" : C.white,
														color: active ? C.sage : C.muted1,
														fontFamily: "system-ui, sans-serif",
														fontSize: 11.5,
														fontWeight: active ? 700 : 500,
														cursor: "pointer",
													}}
												>
													{opt.label}
												</button>
											);
										})}
									</div>
								)}
							</div>
						</div>
					)}
				</div>

				{/* Scroll-offset progress bar */}
				{hasPhotos && effectiveViewMode === "cards" && filteredTotal > 0 && (
					<div
						aria-hidden="true"
						style={{
							position: "relative",
							width: "100%",
							height: 3,
							background: C.pinkSoft,
							overflow: "hidden",
						}}
					>
						<div
							style={{
								height: "100%",
								width: `${Math.round(cardsProgress.scrollRatio * 100)}%`,
								background: `linear-gradient(to right, ${C.red}, ${C.pink})`,
								transition: "width 0.12s linear",
							}}
						/>
					</div>
				)}
			</div>

			{/* Main gallery body */}
			<div
				style={{
					padding: "clamp(24px, 4vw, 40px) clamp(16px, 4vw, 32px) clamp(48px, 6vw, 72px)",
				}}
			>
				{indexError ? (
					<div
						style={{
							maxWidth: 560,
							margin: "40px auto",
							padding: "32px 24px",
							borderRadius: 20,
							background: C.white,
							border: `2px solid ${C.pinkLight}`,
							textAlign: "center",
						}}
					>
						<p
							style={{
								fontFamily: "'Bree Serif', serif",
								fontSize: 18,
								color: C.red,
								margin: "0 0 8px",
							}}
						>
							Ops! Algo deu errado
						</p>
						<p
							style={{
								fontFamily: "system-ui, sans-serif",
								fontSize: 14,
								color: C.muted1,
								margin: 0,
							}}
						>
							{indexError}
						</p>
					</div>
				) : !activeAlbumMeta ? (
					<div style={{ maxWidth: 1120, margin: "0 auto" }}>
						<div
							className="gallery-shimmer"
							style={{
								width: "100%",
								height: "clamp(380px, 60vh, 580px)",
								borderRadius: 24,
								border: `2px solid ${C.pinkLight}`,
							}}
						/>
					</div>
				) : activeAlbumMeta.total === 0 ? (
					<EmptyAlbumState albumLabel={activeAlbumMeta.label} />
				) : effectiveViewMode === "carousel" ? (
					<div key={`${activeTab}-carousel-${galleryRevision}`} className="gallery-fade-up">
						<PhotoCarousel
							album={activeTab}
							scope="highlights"
							total={activeHighlightsTotal}
							hasCuratedHighlights={
								activeAlbumMeta.highlightsTotal > 0 &&
								activeAlbumMeta.highlightsTotal < activeAlbumMeta.total
							}
							pageSize={activeAlbumMeta.pageSize}
							activeIndex={activeCarouselIndex}
							direction={carouselDirection}
							disableKeyboard={modalState !== null || showUploadModal || showAdminModal}
							onChangeIndex={handleCarouselIndexChange}
							onOpenModal={(idx) => setModalState({ index: idx, scope: "highlights" })}
						/>
					</div>
				) : filteredTotal === 0 ? (
					<div
						className="gallery-fade-up"
						style={{
							maxWidth: 620,
							margin: "32px auto",
							padding: "48px 28px",
							background: C.white,
							borderRadius: 24,
							border: `2px dashed ${C.pink}`,
							textAlign: "center",
						}}
					>
						<h3
							style={{
								fontFamily: "'Bree Serif', serif",
								fontSize: 22,
								color: C.red,
								margin: "0 0 10px",
							}}
						>
							Nenhum registro encontrado ainda
						</h3>
						<p
							style={{
								fontFamily: "system-ui, sans-serif",
								fontSize: 14,
								color: C.muted1,
								margin: "0 0 20px",
								lineHeight: 1.6,
							}}
						>
							{sourceFilter === "guest"
								? "Seja a primeira pessoa a compartilhar uma foto ou vídeo que você capturou na festa!"
								: "Nenhuma mídia corresponde ao filtro selecionado."}
						</p>
						{sourceFilter === "guest" && (
							<button
								type="button"
								onClick={() => setShowUploadModal(true)}
								style={{
									display: "inline-flex",
									alignItems: "center",
									gap: 8,
									padding: "11px 22px",
									borderRadius: 999,
									border: "none",
									background: C.sage,
									color: C.white,
									fontFamily: "'Bree Serif', serif",
									fontSize: 14,
									cursor: "pointer",
								}}
							>
								<UploadIcon size={16} />
								<span>Enviar agora</span>
							</button>
						)}
					</div>
				) : (
					<div
						key={`${activeTab}-cards-${sourceFilter}-${mediaFilter}-${galleryRevision}`}
						className="gallery-fade-up"
					>
						<PhotoCardsGrid
							key={`${activeTab}-${sourceFilter}-${mediaFilter}-${galleryRevision}`}
							album={activeTab}
							sourceFilter={sourceFilter}
							mediaFilter={mediaFilter}
							total={filteredTotal}
							pageSize={activeAlbumMeta.pageSize}
							totalPages={filteredTotalPages}
							onOpenModal={(idx) => setModalState({ index: idx, scope: "all" })}
							onScrollInfoChange={handleScrollInfoChange}
						/>
					</div>
				)}
			</div>

			{/* Lightbox modal */}
			{modalState !== null && activeAlbumMeta && activeAlbumMeta.total > 0 && (
				<PhotoModal
					album={activeTab}
					scope={modalState.scope}
					sourceFilter={modalState.scope === "all" ? sourceFilter : "all"}
					mediaFilter={modalState.scope === "all" ? mediaFilter : "all"}
					total={
						modalState.scope === "highlights"
							? activeHighlightsTotal
							: filteredTotal
					}
					pageSize={activeAlbumMeta.pageSize}
					activeIndex={modalState.index}
					onChangeIndex={handleModalIndexChange}
					onClose={() => setModalState(null)}
				/>
			)}

			{showUploadModal && activeAlbumMeta && (
				<GuestUploadModal
					album={activeTab}
					albumLabel={activeAlbumMeta.label}
					onClose={() => {
						setShowUploadModal(false);
						onRefreshAdminPending();
					}}
					onApprovedUpload={() => refreshGalleryIndex(true)}
				/>
			)}

			{showAdminModal && (
				<AdminModerationModal
					onClose={() => setShowAdminModal(false)}
					onLoginSuccess={(admin, pendingCount) => {
						setShowAdminModal(false);
						onAdminLoginSuccess(admin, pendingCount);
					}}
				/>
			)}

			<BackToTopButton onBeforeScrollTop={goToWelcome} />
		</div>
	);
}
