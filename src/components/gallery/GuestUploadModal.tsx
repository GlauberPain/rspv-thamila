import { useEffect, useRef, useState } from "react";
import { C } from "../Constants";
import { uploadGuestMedia } from "../../services/uploadAdminService";
import type { AlbumId, UploadResult } from "../../types/gallery";
import { CheckIcon, CloseIcon, UploadIcon } from "./GalleryIcons";

interface GuestUploadModalProps {
	album: AlbumId;
	albumLabel: string;
	onClose: () => void;
	onApprovedUpload: () => void;
}

interface UploadItemState {
	id: string;
	filename: string;
	status: "uploading" | "approved" | "pending" | "error";
	result?: UploadResult;
	error?: string;
}

export function GuestUploadModal({
	album,
	albumLabel,
	onClose,
	onApprovedUpload,
}: GuestUploadModalProps) {
	const [items, setItems] = useState<UploadItemState[]>([]);
	const [dragOver, setDragOver] = useState(false);
	const [busy, setBusy] = useState(false);
	const inputRef = useRef<HTMLInputElement | null>(null);

	useEffect(() => {
		const prevOverflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";
		return () => {
			document.body.style.overflow = prevOverflow;
		};
	}, []);

	useEffect(() => {
		function handleKeyDown(event: KeyboardEvent) {
			if (event.key === "Escape") onClose();
		}
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [onClose]);

	async function processFiles(fileList: FileList | File[]) {
		const files = Array.from(fileList);
		if (files.length === 0) return;

		setBusy(true);
		let anyApproved = false;

		const initialStates: UploadItemState[] = files.map((file, idx) => ({
			id: `${Date.now()}-${idx}-${file.name}`,
			filename: file.name,
			status: "uploading",
		}));

		setItems((prev) => [...initialStates, ...prev]);

		for (let i = 0; i < files.length; i += 1) {
			const file = files[i];
			const itemId = initialStates[i].id;

			try {
				const result = await uploadGuestMedia(album, file);
				if (result.status === "approved") {
					anyApproved = true;
				}
				setItems((prev) =>
					prev.map((entry) =>
						entry.id === itemId
							? {
								...entry,
								status: result.status,
								result,
							}
							: entry,
					),
				);
			} catch (err) {
				const message =
					err instanceof Error ? err.message : "Erro ao enviar.";
				setItems((prev) =>
					prev.map((entry) =>
						entry.id === itemId
							? {
								...entry,
								status: "error",
								error: message,
							}
							: entry,
					),
				);
			}
		}

		setBusy(false);
		if (anyApproved) {
			onApprovedUpload();
		}
	}

	function handleDrop(e: React.DragEvent) {
		e.preventDefault();
		setDragOver(false);
		if (busy) return;
		if (e.dataTransfer.files?.length) {
			void processFiles(e.dataTransfer.files);
		}
	}

	return (
		<div
			role="dialog"
			aria-modal="true"
			aria-label="Enviar foto ou vídeo"
			className="gallery-modal-backdrop"
			onClick={onClose}
			style={{
				position: "fixed",
				inset: 0,
				zIndex: 100,
				background: "rgba(18, 8, 11, 0.72)",
				backdropFilter: "blur(8px)",
				WebkitBackdropFilter: "blur(8px)",
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				padding: "20px 16px",
			}}
		>
			<div
				onClick={(e) => e.stopPropagation()}
				className="gallery-fade-up"
				style={{
					width: "100%",
					maxWidth: 540,
					maxHeight: "86vh",
					background: C.white,
					borderRadius: 24,
					border: `2px solid ${C.pinkLight}`,
					boxShadow: "0 24px 64px rgba(18, 8, 11, 0.35)",
					display: "flex",
					flexDirection: "column",
					overflow: "hidden",
				}}
			>
				{/* Header */}
				<div
					style={{
						padding: "18px 22px",
						borderBottom: `1px solid ${C.pinkLight}`,
						background: C.blush,
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						gap: 12,
					}}
				>
					<div>
						<h3
							style={{
								fontFamily: "'Bree Serif', serif",
								fontSize: 20,
								color: C.red,
								margin: 0,
							}}
						>
							{albumLabel}
						</h3>
						<p
							style={{
								fontFamily: "system-ui, sans-serif",
								fontSize: 13,
								color: C.muted1,
								margin: "2px 0 0",
							}}
						>
							Compartilhe seus momentos da festa
						</p>
					</div>

					<button
						type="button"
						onClick={onClose}
						aria-label="Fechar"
						style={{
							width: 36,
							height: 36,
							borderRadius: "50%",
							border: `1.5px solid ${C.pinkLight}`,
							background: C.white,
							color: C.black,
							display: "flex",
							alignItems: "center",
							justifyContent: "center",
							cursor: "pointer",
							flexShrink: 0,
						}}
					>
						<CloseIcon size={18} />
					</button>
				</div>

				{/* Body */}
				<div style={{ padding: 22, overflowY: "auto", display: "flex", flexDirection: "column", gap: 16 }}>
					{/* Dropzone */}
					<div
						onDragOver={(e) => {
							e.preventDefault();
							setDragOver(true);
						}}
						onDragLeave={() => setDragOver(false)}
						onDrop={handleDrop}
						onClick={() => {
							if (!busy) inputRef.current?.click();
						}}
						role="button"
						tabIndex={0}
						onKeyDown={(e) => {
							if (!busy && (e.key === "Enter" || e.key === " ")) {
								e.preventDefault();
								inputRef.current?.click();
							}
						}}
						style={{
							padding: "36px 20px",
							borderRadius: 18,
							border: `2px dashed ${dragOver ? C.red : C.pink}`,
							background: dragOver ? C.pinkLight : C.pinkSoft,
							textAlign: "center",
							cursor: busy ? "wait" : "pointer",
							transition: "all 0.18s ease",
						}}
					>
						<input
							ref={inputRef}
							type="file"
							multiple
							accept="image/jpeg,image/png,image/webp,image/avif,video/mp4,video/quicktime,video/webm,video/x-m4v"
							style={{ display: "none" }}
							onChange={(e) => {
								if (e.target.files?.length) {
									void processFiles(e.target.files);
									e.target.value = "";
								}
							}}
						/>

						<div
							style={{
								width: 54,
								height: 54,
								margin: "0 auto 12px",
								borderRadius: "50%",
								background: C.white,
								color: C.red,
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
								border: `1.5px solid ${C.pinkLight}`,
								boxShadow: "0 6px 18px rgba(153,20,33,0.1)",
							}}
						>
							<UploadIcon size={24} />
						</div>

						<p
							style={{
								fontFamily: "'Bree Serif', serif",
								fontSize: 16,
								color: C.black,
								margin: 0,
							}}
						>
							{busy ? "Enviando..." : "Escolher fotos ou vídeos"}
						</p>
					</div>

					{/* Minimal status list */}
					{items.length > 0 && (
						<div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
							{items.map((item) => {
								const isApproved = item.status === "approved";
								const isPending = item.status === "pending";
								const isError = item.status === "error";

								return (
									<div
										key={item.id}
										style={{
											padding: "11px 14px",
											borderRadius: 12,
											border: `1.5px solid ${
												isApproved
													? "#A6D9C4"
													: isPending
														? "#F2D889"
														: isError
															? "#F0AEB3"
															: C.pinkLight
											}`,
											background: isApproved
												? "#F2FBF6"
												: isPending
													? "#FFFAEB"
													: isError
														? "#FFF3F4"
														: C.white,
											display: "flex",
											alignItems: "center",
											justifyContent: "space-between",
											gap: 10,
										}}
									>
										<span
											style={{
												fontFamily: "system-ui, sans-serif",
												fontSize: 13,
												color: C.black,
												overflow: "hidden",
												textOverflow: "ellipsis",
												whiteSpace: "nowrap",
											}}
										>
											{item.filename}
										</span>

										<span
											style={{
												display: "inline-flex",
												alignItems: "center",
												gap: 5,
												fontFamily: "system-ui, sans-serif",
												fontSize: 11,
												fontWeight: 700,
												padding: "4px 10px",
												borderRadius: 999,
												whiteSpace: "nowrap",
												background: isApproved
													? C.sage
													: isPending
														? "#B8860B"
														: isError
															? C.red
															: C.pink,
												color: C.white,
											}}
										>
											{isApproved && <CheckIcon size={12} />}
											{item.status === "uploading"
												? "Enviando..."
												: isApproved
													? "Publicado!"
													: isPending
														? "Recebido"
														: "Erro"}
										</span>
									</div>
								);
							})}
						</div>
					)}
				</div>
			</div>
		</div>
	);
}
