import { useEffect, useRef, useState } from "react";
import { C } from "../Constants";
import {
	downloadPhoto,
	fetchPhotoAtIndex,
	prefetchImage,
	resolveMediaUrl,
} from "../../services/galleryService";
import type {
	AlbumId,
	GalleryPhoto,
	GalleryScope,
	GallerySource,
	MediaFilter,
} from "../../types/gallery";
import {
	ChevronLeftIcon,
	ChevronRightIcon,
	CloseIcon,
	DownloadIcon,
} from "./GalleryIcons";

interface PhotoModalProps {
	album: AlbumId;
	scope?: GalleryScope;
	sourceFilter?: GallerySource;
	mediaFilter?: MediaFilter;
	total: number;
	pageSize: number;
	activeIndex: number;
	onChangeIndex: (nextIndex: number) => void;
	onClose: () => void;
}

export function PhotoModal({
	album,
	scope = "all",
	sourceFilter = "all",
	mediaFilter = "all",
	total,
	pageSize,
	activeIndex,
	onChangeIndex,
	onClose,
}: PhotoModalProps) {
	const [photo, setPhoto] = useState<GalleryPhoto | null>(null);
	const [error, setError] = useState(false);
	const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
	const [direction, setDirection] = useState<"next" | "prev" | "fade">("fade");
	const touchStartXRef = useRef<number | null>(null);

	useEffect(() => {
		const prevOverflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";
		return () => {
			document.body.style.overflow = prevOverflow;
		};
	}, []);

	useEffect(() => {
		let cancelled = false;

		fetchPhotoAtIndex(album, activeIndex, pageSize, scope, sourceFilter, mediaFilter)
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

			fetchPhotoAtIndex(album, prevIdx, pageSize, scope, sourceFilter, mediaFilter)
				.then((item) => {
					if (!cancelled && item && item.mediaType === "image") {
						prefetchImage(item.displayUrl ?? item.url);
					}
				})
				.catch(() => undefined);

			fetchPhotoAtIndex(album, nextIdx, pageSize, scope, sourceFilter, mediaFilter)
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
	}, [album, activeIndex, mediaFilter, pageSize, scope, sourceFilter, total]);

	useEffect(() => {
		function handleKeyDown(event: KeyboardEvent) {
			if (event.key === "Escape") {
				onClose();
			} else if (event.key === "ArrowLeft" && total > 1) {
				setDirection("prev");
				onChangeIndex((activeIndex - 1 + total) % total);
			} else if (event.key === "ArrowRight" && total > 1) {
				setDirection("next");
				onChangeIndex((activeIndex + 1) % total);
			}
		}

		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [activeIndex, onChangeIndex, onClose, total]);

	function goPrev() {
		if (total <= 1) return;
		setDirection("prev");
		onChangeIndex((activeIndex - 1 + total) % total);
	}

	function goNext() {
		if (total <= 1) return;
		setDirection("next");
		onChangeIndex((activeIndex + 1) % total);
	}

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

	const isCurrentPhotoMatching = photo !== null && photo.index === activeIndex;
	const isVideo = isCurrentPhotoMatching && photo.mediaType === "video";
	const resolvedSrc = isCurrentPhotoMatching
		? resolveMediaUrl(isVideo ? photo.url : (photo.displayUrl ?? photo.url))
		: null;
	const isImageReady = isVideo || (resolvedSrc !== null && loadedUrl === resolvedSrc);
	const animClass =
		direction === "next"
			? "carousel-enter-next"
			: direction === "prev"
				? "carousel-enter-prev"
				: "carousel-enter-fade";

	return (
		<div
			role="dialog"
			aria-modal="true"
			aria-label={`Visualização da foto ${activeIndex + 1} de ${total}`}
			className="gallery-modal-backdrop"
			onClick={onClose}
			onTouchStart={handleTouchStart}
			onTouchEnd={handleTouchEnd}
			style={{
				position: "fixed",
				inset: 0,
				zIndex: 100,
				background: "rgba(18, 8, 11, 0.93)",
				backdropFilter: "blur(16px)",
				WebkitBackdropFilter: "blur(16px)",
				display: "flex",
				flexDirection: "column",
			}}
		>
			{/* Top bar */}
			<div
				onClick={(e) => e.stopPropagation()}
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					gap: 12,
					padding: "16px clamp(16px, 4vw, 32px)",
					borderBottom: "1px solid rgba(255,255,255,0.1)",
					flexWrap: "wrap",
				}}
			>
				<div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
					<span
						style={{
							fontFamily: "'Bree Serif', serif",
							fontSize: 15,
							color: C.white,
							whiteSpace: "nowrap",
						}}
					>
						{scope === "highlights" ? "✨ " : ""}{activeIndex + 1} / {total}
					</span>
				</div>

				<div style={{ display: "flex", alignItems: "center", gap: 10 }}>
					{isCurrentPhotoMatching && (
						<button
							type="button"
							onClick={() => downloadPhoto(photo)}
							aria-label="Baixar"
							title="Baixar"
							style={{
								width: 40,
								height: 40,
								padding: 0,
								borderRadius: "50%",
								border: "1px solid rgba(244,126,153,0.45)",
								background: C.red,
								color: C.white,
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
								cursor: "pointer",
								boxShadow: "0 4px 18px rgba(153,20,33,0.4)",
								transition: "transform 0.15s ease, background 0.15s ease",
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
							<DownloadIcon size={17} />
						</button>
					)}

					<button
						type="button"
						onClick={onClose}
						aria-label="Fechar visualização"
						style={{
							width: 40,
							height: 40,
							borderRadius: "50%",
							border: "1px solid rgba(255,255,255,0.2)",
							background: "rgba(255,255,255,0.08)",
							color: C.white,
							display: "flex",
							alignItems: "center",
							justifyContent: "center",
							cursor: "pointer",
							transition: "background 0.15s ease",
						}}
						onMouseEnter={(e) => {
							e.currentTarget.style.background = "rgba(255,255,255,0.2)";
						}}
						onMouseLeave={(e) => {
							e.currentTarget.style.background = "rgba(255,255,255,0.08)";
						}}
					>
						<CloseIcon size={20} />
					</button>
				</div>
			</div>

			{/* Main stage */}
			<div
				style={{
					flex: 1,
					position: "relative",
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					padding: "20px clamp(16px, 5vw, 84px)",
					minHeight: 0,
				}}
			>
				{total > 1 && (
					<button
						type="button"
						onClick={(e) => {
							e.stopPropagation();
							goPrev();
						}}
						aria-label="Foto anterior"
						style={{
							position: "absolute",
							left: "clamp(10px, 2.5vw, 28px)",
							top: "50%",
							transform: "translateY(-50%)",
							zIndex: 5,
							width: 48,
							height: 48,
							borderRadius: "50%",
							border: "1px solid rgba(255,255,255,0.22)",
							background: "rgba(24, 10, 14, 0.72)",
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
							e.currentTarget.style.transform = "translateY(-50%) scale(1.06)";
						}}
						onMouseLeave={(e) => {
							e.currentTarget.style.background = "rgba(24, 10, 14, 0.72)";
							e.currentTarget.style.transform = "translateY(-50%) scale(1)";
						}}
					>
						<ChevronLeftIcon size={26} />
					</button>
				)}

				<div
					onClick={(e) => e.stopPropagation()}
					style={{
						position: "relative",
						maxWidth: "90vw",
						maxHeight: "78vh",
						display: "flex",
						alignItems: "center",
						justifyContent: "center",
					}}
				>
					{error ? (
						<div
							style={{
								padding: "28px 36px",
								borderRadius: 16,
								background: "rgba(255,255,255,0.06)",
								border: "1px solid rgba(244,126,153,0.3)",
								color: C.white,
								fontFamily: "system-ui, sans-serif",
								fontSize: 14,
								textAlign: "center",
							}}
						>
							Não foi possível carregar esta foto.
						</div>
					) : (
						<>
							{!isImageReady && (
								<div
									className="gallery-shimmer-dark"
									style={{
										position: resolvedSrc ? "absolute" : "relative",
										width: resolvedSrc ? "100%" : "min(72vw, 680px)",
										height: resolvedSrc ? "100%" : "min(62vh, 480px)",
										minWidth: 220,
										minHeight: 220,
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
											border: "3px solid rgba(255,255,255,0.18)",
											borderTopColor: C.pink,
										}}
									/>
								</div>
							)}

							{isCurrentPhotoMatching && resolvedSrc && (
								isVideo ? (
									<video
										key={photo.id}
										src={resolvedSrc}
										controls
										autoPlay
										playsInline
										onError={() => setError(true)}
										className={animClass}
										style={{
											maxWidth: "90vw",
											maxHeight: "78vh",
											width: "auto",
											height: "auto",
											borderRadius: 14,
											boxShadow: "0 20px 60px rgba(0,0,0,0.55)",
											display: "block",
										}}
									/>
								) : (
									<img
										key={photo.id}
										src={resolvedSrc}
										alt={`Foto ${photo.index + 1} - ${photo.filename}`}
										onLoad={() => setLoadedUrl(resolvedSrc)}
										onError={() => setError(true)}
										className={isImageReady ? animClass : undefined}
										style={{
											maxWidth: "90vw",
											maxHeight: "78vh",
											width: "auto",
											height: "auto",
											objectFit: "contain",
											borderRadius: 14,
											boxShadow: "0 20px 60px rgba(0,0,0,0.55)",
											opacity: isImageReady ? 1 : 0,
											transition: "opacity 0.25s ease",
											display: "block",
										}}
									/>
								)
							)}
						</>
					)}
				</div>

				{total > 1 && (
					<button
						type="button"
						onClick={(e) => {
							e.stopPropagation();
							goNext();
						}}
						aria-label="Próxima foto"
						style={{
							position: "absolute",
							right: "clamp(10px, 2.5vw, 28px)",
							top: "50%",
							transform: "translateY(-50%)",
							zIndex: 5,
							width: 48,
							height: 48,
							borderRadius: "50%",
							border: "1px solid rgba(255,255,255,0.22)",
							background: "rgba(24, 10, 14, 0.72)",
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
							e.currentTarget.style.transform = "translateY(-50%) scale(1.06)";
						}}
						onMouseLeave={(e) => {
							e.currentTarget.style.background = "rgba(24, 10, 14, 0.72)";
							e.currentTarget.style.transform = "translateY(-50%) scale(1)";
						}}
					>
						<ChevronRightIcon size={26} />
					</button>
				)}
			</div>
		</div>
	);
}
