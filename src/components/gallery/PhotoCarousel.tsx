import { useCallback, useEffect, useRef, useState } from "react";
import { C } from "../Constants";
import {
	downloadPhoto,
	fetchPhotoAtIndex,
	prefetchImage,
	resolveMediaUrl,
} from "../../services/galleryService";
import type { AlbumId, GalleryPhoto, GalleryScope } from "../../types/gallery";
import {
	ChevronLeftIcon,
	ChevronRightIcon,
	DownloadIcon,
	ExpandIcon,
	PauseIcon,
	PlayIcon,
	VideoIcon,
} from "./GalleryIcons";

interface PhotoCarouselProps {
	album: AlbumId;
	scope?: GalleryScope;
	total: number;
	hasCuratedHighlights?: boolean;
	pageSize: number;
	activeIndex: number;
	direction: "next" | "prev" | "jump";
	disableKeyboard: boolean;
	onChangeIndex: (index: number, direction: "next" | "prev" | "jump") => void;
	onOpenModal: (index: number) => void;
}

const MAX_DOTS = 9;

export function PhotoCarousel({
	album,
	scope = "highlights",
	total,
	hasCuratedHighlights = false,
	pageSize,
	activeIndex,
	direction,
	disableKeyboard,
	onChangeIndex,
	onOpenModal,
}: PhotoCarouselProps) {
	const [photo, setPhoto] = useState<GalleryPhoto | null>(null);
	const [error, setError] = useState(false);
	const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
	const [isPlaying, setIsPlaying] = useState(true);
	const touchStartXRef = useRef<number | null>(null);

	const goPrev = useCallback(() => {
		if (total <= 1) return;
		onChangeIndex((activeIndex - 1 + total) % total, "prev");
	}, [activeIndex, onChangeIndex, total]);

	const goNext = useCallback(() => {
		if (total <= 1) return;
		onChangeIndex((activeIndex + 1) % total, "next");
	}, [activeIndex, onChangeIndex, total]);

	useEffect(() => {
		let cancelled = false;

		fetchPhotoAtIndex(album, activeIndex, pageSize, scope)
			.then((item) => {
				if (cancelled) return;
				if (!item) {
					setError(true);
					return;
				}
				setError(false);
				setPhoto(item);
			})
			.catch(() => {
				if (!cancelled) setError(true);
			});

		if (total > 1) {
			const prevIdx = (activeIndex - 1 + total) % total;
			const nextIdx = (activeIndex + 1) % total;

			fetchPhotoAtIndex(album, prevIdx, pageSize, scope)
				.then((item) => {
					if (!cancelled && item && item.mediaType === "image") {
						prefetchImage(item.displayUrl ?? item.url);
					}
				})
				.catch(() => undefined);

			fetchPhotoAtIndex(album, nextIdx, pageSize, scope)
				.then((item) => {
					if (!cancelled && item && item.mediaType === "image") {
						prefetchImage(item.displayUrl ?? item.url);
					}
				})
				.catch(() => undefined);
		}

		return () => {
			cancelled = true;
		};
	}, [album, activeIndex, pageSize, scope, total]);

	useEffect(() => {
		if (disableKeyboard) return;

		function handleKeyDown(event: KeyboardEvent) {
			if (event.key === "ArrowLeft") {
				goPrev();
			} else if (event.key === "ArrowRight") {
				goNext();
			}
		}

		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [disableKeyboard, goNext, goPrev]);

	useEffect(() => {
		if (!isPlaying || disableKeyboard || total <= 1) return;

		const timer = window.setInterval(() => {
			goNext();
		}, 4500);

		return () => window.clearInterval(timer);
	}, [disableKeyboard, goNext, isPlaying, total]);

	function handleTouchStart(e: React.TouchEvent) {
		touchStartXRef.current = e.touches[0]?.clientX ?? null;
	}

	function handleTouchEnd(e: React.TouchEvent) {
		if (touchStartXRef.current === null) return;
		const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
		const deltaX = endX - touchStartXRef.current;
		touchStartXRef.current = null;

		if (Math.abs(deltaX) < 45) return;
		if (deltaX < 0) goNext();
		else goPrev();
	}

	const isPhotoMatching = photo !== null && photo.index === activeIndex;
	const isVideo = isPhotoMatching && photo.mediaType === "video";
	const resolvedSrc = isPhotoMatching
		? resolveMediaUrl(isVideo ? photo.url : (photo.displayUrl ?? photo.url))
		: null;
	const isImageReady = isVideo || (resolvedSrc !== null && loadedUrl === resolvedSrc);
	const animClass =
		direction === "next"
			? "carousel-enter-next"
			: direction === "prev"
				? "carousel-enter-prev"
				: "carousel-enter-fade";

	const dotCount = Math.min(total, MAX_DOTS);
	const halfWindow = Math.floor(dotCount / 2);
	let windowStart = Math.max(0, activeIndex - halfWindow);
	if (windowStart + dotCount > total) {
		windowStart = Math.max(0, total - dotCount);
	}
	const dotIndices = Array.from({ length: dotCount }, (_, i) => windowStart + i);

	return (
		<div style={{ maxWidth: 1120, margin: "0 auto" }}>
			{/* Stage */}
			<div
				onClick={() => onOpenModal(activeIndex)}
				onTouchStart={handleTouchStart}
				onTouchEnd={handleTouchEnd}
				role="button"
				tabIndex={0}
				onKeyDown={(e) => {
					if (e.key === "Enter" || e.key === " ") {
						e.preventDefault();
						onOpenModal(activeIndex);
					}
				}}
				aria-label={`Abrir item ${activeIndex + 1} em tela cheia`}
				style={{
					position: "relative",
					width: "100%",
					height: "clamp(400px, 68vh, 660px)",
					borderRadius: 24,
					border: `2px solid ${C.pinkLight}`,
					background: "#1B0C10",
					overflow: "hidden",
					boxShadow: "0 20px 52px rgba(153,20,33,0.14), 0 4px 16px rgba(0,0,0,0.08)",
					cursor: "zoom-in",
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					userSelect: "none",
				}}
			>
				{/* Ambient blurred background for images */}
				{isPhotoMatching && !isVideo && resolvedSrc && (
					<img
						src={resolvedSrc}
						alt=""
						aria-hidden="true"
						style={{
							position: "absolute",
							inset: 0,
							width: "100%",
							height: "100%",
							objectFit: "cover",
							filter: "blur(30px) saturate(1.15)",
							transform: "scale(1.14)",
							opacity: isImageReady ? 0.34 : 0,
							transition: "opacity 0.5s ease",
							pointerEvents: "none",
						}}
					/>
				)}

				{/* Subtle vignette */}
				<div
					aria-hidden="true"
					style={{
						position: "absolute",
						inset: 0,
						background:
							"linear-gradient(180deg, rgba(18,8,11,0.48) 0%, transparent 22%, transparent 82%, rgba(18,8,11,0.28) 100%)",
						pointerEvents: "none",
						zIndex: 2,
					}}
				/>

				{/* Top overlay bar — minimal */}
				<div
					onClick={(e) => e.stopPropagation()}
					style={{
						position: "absolute",
						top: 0,
						left: 0,
						right: 0,
						zIndex: 4,
						padding: "14px clamp(12px, 2.5vw, 20px)",
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						gap: 10,
					}}
				>
					<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
						<span
							style={{
								fontFamily: "'Bree Serif', serif",
								fontSize: 13,
								color: C.white,
								background: "rgba(18, 8, 11, 0.62)",
								backdropFilter: "blur(10px)",
								border: "1px solid rgba(255,255,255,0.18)",
								borderRadius: 999,
								padding: "6px 14px",
							}}
						>
							{scope === "highlights" && hasCuratedHighlights
								? `✨ Destaques · ${activeIndex + 1} / ${total}`
								: `${activeIndex + 1} / ${total}`}
						</span>
						{isVideo && (
							<span
								style={{
									display: "inline-flex",
									alignItems: "center",
									gap: 4,
									padding: "5px 10px",
									borderRadius: 999,
									background: "rgba(153, 20, 33, 0.85)",
									color: C.white,
									fontSize: 11,
									fontWeight: 700,
								}}
							>
								<VideoIcon size={12} />
							</span>
						)}
					</div>

					<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
						{total > 1 && (
							<button
								type="button"
								onClick={() => setIsPlaying((prev) => !prev)}
								aria-label={isPlaying ? "Pausar" : "Reproduzir"}
								title={isPlaying ? "Pausar" : "Reproduzir"}
								style={{
									width: 38,
									height: 38,
									padding: 0,
									borderRadius: "50%",
									border: "1px solid rgba(255,255,255,0.22)",
									background: isPlaying
										? "rgba(244,126,153,0.34)"
										: "rgba(18,8,11,0.62)",
									backdropFilter: "blur(10px)",
									color: C.white,
									display: "flex",
									alignItems: "center",
									justifyContent: "center",
									cursor: "pointer",
									transition: "background 0.16s ease, transform 0.16s ease",
								}}
								onMouseEnter={(e) => {
									e.currentTarget.style.transform = "scale(1.06)";
								}}
								onMouseLeave={(e) => {
									e.currentTarget.style.transform = "scale(1)";
								}}
							>
								{isPlaying ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
							</button>
						)}

						{isPhotoMatching && (
							<button
								type="button"
								onClick={() => downloadPhoto(photo)}
								aria-label="Baixar"
								title="Baixar"
								style={{
									width: 38,
									height: 38,
									padding: 0,
									borderRadius: "50%",
									border: "1px solid rgba(244,126,153,0.45)",
									background: C.red,
									color: C.white,
									display: "flex",
									alignItems: "center",
									justifyContent: "center",
									cursor: "pointer",
									boxShadow: "0 4px 14px rgba(153,20,33,0.35)",
									transition: "background 0.16s ease, transform 0.16s ease",
								}}
								onMouseEnter={(e) => {
									e.currentTarget.style.background = "#B31928";
									e.currentTarget.style.transform = "scale(1.06)";
								}}
								onMouseLeave={(e) => {
									e.currentTarget.style.background = C.red;
									e.currentTarget.style.transform = "scale(1)";
								}}
							>
								<DownloadIcon size={16} />
							</button>
						)}

						<button
							type="button"
							onClick={() => onOpenModal(activeIndex)}
							aria-label="Ampliar"
							title="Ampliar"
							style={{
								width: 38,
								height: 38,
								padding: 0,
								borderRadius: "50%",
								border: "1px solid rgba(255,255,255,0.22)",
								background: "rgba(18,8,11,0.62)",
								backdropFilter: "blur(10px)",
								color: C.white,
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
								cursor: "pointer",
								transition: "background 0.16s ease, transform 0.16s ease",
							}}
							onMouseEnter={(e) => {
								e.currentTarget.style.background = "rgba(255,255,255,0.22)";
								e.currentTarget.style.transform = "scale(1.06)";
							}}
							onMouseLeave={(e) => {
								e.currentTarget.style.background = "rgba(18,8,11,0.62)";
								e.currentTarget.style.transform = "scale(1)";
							}}
						>
							<ExpandIcon size={15} />
						</button>
					</div>
				</div>

				{/* Center media */}
				<div
					style={{
						position: "relative",
						zIndex: 1,
						width: "100%",
						height: "100%",
						display: "flex",
						alignItems: "center",
						justifyContent: "center",
						padding: "56px clamp(46px, 7vw, 76px) 28px",
					}}
				>
					{error ? (
						<div
							style={{
								padding: "20px 28px",
								borderRadius: 16,
								background: "rgba(255,255,255,0.08)",
								color: C.white,
								fontSize: 14,
							}}
						>
							Não foi possível carregar.
						</div>
					) : (
						<>
							{!isImageReady && (
								<div
									className="gallery-shimmer-dark"
									style={{
										position: "absolute",
										inset: "58px clamp(52px, 8vw, 90px) 32px",
										borderRadius: 16,
										display: "flex",
										alignItems: "center",
										justifyContent: "center",
									}}
								>
									<div
										className="gallery-spinner"
										style={{
											width: 34,
											height: 34,
											borderRadius: "50%",
											border: "3px solid rgba(255,255,255,0.2)",
											borderTopColor: C.pink,
										}}
									/>
								</div>
							)}

							{isPhotoMatching && resolvedSrc && (
								isVideo ? (
									<video
										key={photo.id}
										src={resolvedSrc}
										muted
										playsInline
										autoPlay
										loop
										onError={() => setError(true)}
										className={animClass}
										style={{
											maxWidth: "100%",
											maxHeight: "100%",
											width: "auto",
											height: "auto",
											borderRadius: 14,
											boxShadow: "0 18px 46px rgba(0,0,0,0.45)",
										}}
									/>
								) : (
									<img
										key={photo.id}
										src={resolvedSrc}
										alt=""
										onLoad={() => setLoadedUrl(resolvedSrc)}
										onError={() => setError(true)}
										className={isImageReady ? animClass : undefined}
										style={{
											maxWidth: "100%",
											maxHeight: "100%",
											width: "auto",
											height: "auto",
											objectFit: "contain",
											borderRadius: 14,
											boxShadow: "0 18px 46px rgba(0,0,0,0.45)",
											opacity: isImageReady ? 1 : 0,
											transition: "opacity 0.25s ease",
										}}
									/>
								)
							)}
						</>
					)}
				</div>

				{/* Navigation arrows */}
				{total > 1 && (
					<>
						<button
							type="button"
							onClick={(e) => {
								e.stopPropagation();
								goPrev();
							}}
							aria-label="Anterior"
							style={{
								position: "absolute",
								left: "clamp(10px, 2vw, 20px)",
								top: "50%",
								transform: "translateY(-50%)",
								zIndex: 4,
								width: 46,
								height: 46,
								borderRadius: "50%",
								border: "1px solid rgba(255,255,255,0.24)",
								background: "rgba(18, 8, 11, 0.62)",
								backdropFilter: "blur(8px)",
								color: C.white,
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
								cursor: "pointer",
								transition: "background 0.18s ease, transform 0.18s ease",
							}}
							onMouseEnter={(e) => {
								e.currentTarget.style.background = C.red;
								e.currentTarget.style.transform = "translateY(-50%) scale(1.07)";
							}}
							onMouseLeave={(e) => {
								e.currentTarget.style.background = "rgba(18, 8, 11, 0.62)";
								e.currentTarget.style.transform = "translateY(-50%) scale(1)";
							}}
						>
							<ChevronLeftIcon size={24} />
						</button>

						<button
							type="button"
							onClick={(e) => {
								e.stopPropagation();
								goNext();
							}}
							aria-label="Próxima"
							style={{
								position: "absolute",
								right: "clamp(10px, 2vw, 20px)",
								top: "50%",
								transform: "translateY(-50%)",
								zIndex: 4,
								width: 46,
								height: 46,
								borderRadius: "50%",
								border: "1px solid rgba(255,255,255,0.24)",
								background: "rgba(18, 8, 11, 0.62)",
								backdropFilter: "blur(8px)",
								color: C.white,
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
								cursor: "pointer",
								transition: "background 0.18s ease, transform 0.18s ease",
							}}
							onMouseEnter={(e) => {
								e.currentTarget.style.background = C.red;
								e.currentTarget.style.transform = "translateY(-50%) scale(1.07)";
							}}
							onMouseLeave={(e) => {
								e.currentTarget.style.background = "rgba(18, 8, 11, 0.62)";
								e.currentTarget.style.transform = "translateY(-50%) scale(1)";
							}}
						>
							<ChevronRightIcon size={24} />
						</button>
					</>
				)}
			</div>

			{/* Centered minimalist indicator dots only */}
			{total > 1 && (
				<div
					style={{
						marginTop: 18,
						display: "flex",
						justifyContent: "center",
					}}
				>
					<div
						role="tablist"
						aria-label="Indicadores"
						style={{
							display: "flex",
							alignItems: "center",
							gap: 7,
							padding: "8px 14px",
							borderRadius: 999,
							background: C.white,
							border: `1px solid ${C.pinkLight}`,
							boxShadow: "0 4px 16px rgba(153,20,33,0.06)",
						}}
					>
						{windowStart > 0 && (
							<span style={{ fontSize: 11, color: C.muted1, paddingRight: 2 }}>…</span>
						)}
						{dotIndices.map((idx) => {
							const isActive = idx === activeIndex;
							return (
								<button
									key={idx}
									type="button"
									role="tab"
									aria-selected={isActive}
									aria-label={`Item ${idx + 1}`}
									onClick={() =>
										onChangeIndex(
											idx,
											idx > activeIndex ? "next" : idx < activeIndex ? "prev" : "jump",
										)
									}
									style={{
										width: isActive ? 24 : 8,
										height: 8,
										padding: 0,
										borderRadius: 999,
										border: "none",
										background: isActive ? C.red : C.pink,
										opacity: isActive ? 1 : 0.42,
										cursor: "pointer",
										transition: "width 0.25s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease, background 0.2s ease",
									}}
								/>
							);
						})}
						{windowStart + dotCount < total && (
							<span style={{ fontSize: 11, color: C.muted1, paddingLeft: 2 }}>…</span>
						)}
					</div>
				</div>
			)}
		</div>
	);
}
