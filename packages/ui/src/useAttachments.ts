import { ATTACHMENT_LIMITS, type AttachmentRef, type UploadedFile } from "@nexo-dot/protocol";
import { useCallback, useMemo, useState } from "react";
import { formatSize, type Uploader } from "./uploads.ts";

/** A file the user attached to the message they are writing. */
export interface PendingFile {
	id: string;
	file: File;
	/** Uploading: 0 to 1. */
	progress?: number;
	uploaded?: UploadedFile;
	/** It cannot be sent (over a limit); the user removes it. */
	refused?: string;
	/** The last upload failed; sending again retries it. */
	error?: string;
}

export interface AttachmentControls {
	files: PendingFile[];
	uploading: boolean;
	add(files: File[]): void;
	remove(id: string): void;
	/** Uploads what is not uploaded yet, one message folder for all; undefined when one failed. */
	upload(batch: PendingFile[]): Promise<AttachmentRef[] | undefined>;
	removeSent(batch: PendingFile[]): void;
}

let nextId = 0;

/** The files of the message being written (S31.1); undefined without an uploader. */
export function useAttachments(uploader?: Uploader): AttachmentControls | undefined {
	const [files, setFiles] = useState<PendingFile[]>([]);
	const [uploading, setUploading] = useState(false);

	const update = useCallback((id: string, change: (file: PendingFile) => PendingFile) => {
		setFiles((list) => list.map((f) => (f.id === id ? change(f) : f)));
	}, []);

	const add = useCallback((added: File[]) => {
		const items = added.map((file) => ({ id: `a${++nextId}`, file }));
		setFiles((list) => checkLimits([...list, ...items]));
	}, []);

	const remove = useCallback((id: string) => {
		setFiles((list) => list.filter((f) => f.id !== id));
	}, []);

	const removeSent = useCallback((batch: PendingFile[]) => {
		const ids = new Set(batch.map((file) => file.id));
		setFiles((list) => checkLimits(list.filter((file) => !ids.has(file.id))));
	}, []);

	const upload = useCallback(
		async (list: PendingFile[]) => {
			if (!uploader) return undefined;
			if (list.some((f) => f.refused)) return undefined;
			setUploading(true);
			let uploadId = list.find((f) => f.uploaded)?.uploaded?.uploadId;
			const refs: AttachmentRef[] = [];
			let failed = false;
			try {
				for (const item of list) {
					let done = item.uploaded;
					if (!done) {
						update(item.id, ({ error: _error, ...f }) => ({ ...f, progress: 0 }));
						try {
							done = await uploader(item.file, {
								...(uploadId ? { uploadId } : {}),
								onProgress: (progress) => update(item.id, (f) => ({ ...f, progress })),
							});
							const uploaded = done;
							update(item.id, ({ progress: _progress, ...f }) => ({ ...f, uploaded }));
						} catch (error) {
							failed = true;
							const message = (error as Error).message || "No se pudo subir.";
							update(item.id, ({ progress: _progress, ...f }) => ({ ...f, error: message }));
							continue;
						}
					}
					uploadId ??= done.uploadId;
					refs.push({ uploadId: done.uploadId, name: done.name });
				}
			} finally {
				setUploading(false);
			}
			return failed ? undefined : refs;
		},
		[uploader, update],
	);

	return useMemo(
		() => (uploader ? { files, uploading, add, remove, upload, removeSent } : undefined),
		[uploader, files, uploading, add, remove, upload, removeSent],
	);
}

function checkLimits(files: PendingFile[]): PendingFile[] {
	let count = 0;
	let bytes = 0;
	return files.map(({ refused: _refused, ...item }) => {
		const size = item.file.size;
		if (count >= ATTACHMENT_LIMITS.files) {
			return { ...item, refused: `Demasiados archivos: como máximo ${ATTACHMENT_LIMITS.files} por mensaje.` };
		}
		if (size > ATTACHMENT_LIMITS.fileBytes) {
			return {
				...item,
				refused: `Demasiado grande: como máximo ${formatSize(ATTACHMENT_LIMITS.fileBytes)} por archivo.`,
			};
		}
		if (bytes + size > ATTACHMENT_LIMITS.messageBytes) {
			return {
				...item,
				refused: `Juntos pesan demasiado: como máximo ${formatSize(ATTACHMENT_LIMITS.messageBytes)} por mensaje.`,
			};
		}
		count++;
		bytes += size;
		return item;
	});
}
