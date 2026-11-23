import { onBeforeUnmount, ref, shallowRef, watch } from 'vue';

/** 封面选择与裁剪结果分离，上传只能使用确认过的图片。 */
export const useCoverCrop = () => {
  const selectedCoverFile = shallowRef<File | null>(null);
  const coverFile = shallowRef<File | null>(null);
  const cropDialogOpen = ref(false);
  const cropSourceUrl = ref('');
  const release = () => {
    if (cropSourceUrl.value) URL.revokeObjectURL(cropSourceUrl.value);
    cropSourceUrl.value = '';
  };
  const cancelCrop = () => {
    cropDialogOpen.value = false;
    selectedCoverFile.value = null;
    coverFile.value = null;
    release();
  };
  /** 将确认结果同步到文件选择框，监听器会跳过这份已裁剪文件。 */
  const confirmCrop = (file: File) => {
    coverFile.value = file;
    selectedCoverFile.value = file;
    cropDialogOpen.value = false;
    release();
  };
  watch(selectedCoverFile, (file) => {
    if (file === coverFile.value) return;
    release();
    coverFile.value = null;
    if (!file) {
      cropDialogOpen.value = false;
      return;
    }
    cropSourceUrl.value = URL.createObjectURL(file);
    cropDialogOpen.value = true;
  });
  onBeforeUnmount(release);
  return {
    selectedCoverFile,
    coverFile,
    cropDialogOpen,
    cropSourceUrl,
    confirmCrop,
    cancelCrop,
  };
};
