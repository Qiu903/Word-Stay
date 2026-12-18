import React, { useMemo, useState } from 'react';
import { Image, Input, Text, View } from '@tarojs/components';
import Taro, { useDidShow } from '@tarojs/taro';
import classnames from 'classnames';
import { useWords } from '@/context/words';
import { OCR_API_BASE, OCR_HEALTH_ENDPOINT, OCR_PAGE_ENDPOINT } from '@/config/ocr';
import { getCoreChunk } from '@/utils/learning';
import { addNotebookWords, loadNotebook } from '@/utils/notebook';
import type { OcrCandidate, PageOcrResponse } from '@/types/ocr';
import type { Word } from '@/types/word';
import styles from './index.module.scss';

type LayoutMode = 'wordbook' | 'general';

const LAYOUTS: { value: LayoutMode; label: string }[] = [
  { value: 'wordbook', label: '单词本' },
  { value: 'general', label: '普通页面' },
];

interface ResultItem {
  key: string;
  line: number;
  textRaw: string;
  text: string;
  corrected: boolean;
  confidence: number;
  candidates: OcrCandidate[];
  // 用户手动补加的单词/词组（没被识别上的）
  manual?: boolean;
}

interface CandidateChip {
  label: string;
  value: string;
  raw?: boolean;
}

const ScanPage: React.FC = () => {
  const { words } = useWords();
  const libraryMap = useMemo(() => {
    const map = new Map<string, Word>();
    words.forEach((word) => map.set(word.word.toLowerCase(), word));
    return map;
  }, [words]);

  const [imagePath, setImagePath] = useState('');
  const [layout, setLayout] = useState<LayoutMode>('wordbook');
  const [recognizing, setRecognizing] = useState(false);
  const [results, setResults] = useState<ResultItem[]>([]);
  const [error, setError] = useState('');
  const [serviceOnline, setServiceOnline] = useState<boolean | null>(null);
  const [notebookCount, setNotebookCount] = useState(0);
  const [savedCount, setSavedCount] = useState(0);
  const [filteredCount, setFilteredCount] = useState(0);
  const [manualText, setManualText] = useState('');

  const refreshNotebookCount = () => setNotebookCount(loadNotebook().length);

  useDidShow(() => {
    refreshNotebookCount();
    Taro.request({ url: OCR_HEALTH_ENDPOINT, method: 'GET', timeout: 3000 })
      .then((res) => {
        const data = res.data as { ok?: boolean } | undefined;
        setServiceOnline(res.statusCode === 200 && Boolean(data && data.ok));
      })
      .catch(() => setServiceOnline(false));
  });

  const goNotebook = () => {
    Taro.navigateTo({ url: '/pages/notebook/index' });
  };

  const pickImage = async (source: 'camera' | 'album') => {
    try {
      const res = await Taro.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sourceType: [source],
        sizeType: ['original'],
        camera: 'back',
      });
      const file = res.tempFiles && res.tempFiles[0];
      if (!file || !file.tempFilePath) {
        return;
      }
      setImagePath(file.tempFilePath);
      setResults([]);
      setError('');
      setSavedCount(0);
      setFilteredCount(0);
    } catch (err) {
      const message = String((err as { errMsg?: string })?.errMsg || '');
      if (message.includes('cancel')) {
        return;
      }
      Taro.showToast({ title: '选择图片失败，请重试', icon: 'none' });
    }
  };

  const changeLayout = (next: LayoutMode) => {
    if (recognizing || layout === next) {
      return;
    }
    setLayout(next);
    if (results.length || error) {
      setResults([]);
      setError('');
      setSavedCount(0);
      setFilteredCount(0);
    }
  };

  const handleRecognize = async () => {
    if (!imagePath || recognizing) {
      return;
    }
    setRecognizing(true);
    setError('');
    setResults([]);
    setSavedCount(0);
    setFilteredCount(0);
    try {
      const res = await Taro.uploadFile({
        url: OCR_PAGE_ENDPOINT,
        filePath: imagePath,
        name: 'image',
        formData: { layout, lexicon_id: 'cizhuhui' },
        timeout: 120000,
      });
      let payload: PageOcrResponse | null = null;
      try {
        payload = JSON.parse(res.data || '{}') as PageOcrResponse;
      } catch {
        payload = null;
      }
      if (res.statusCode !== 200 || !payload || !payload.ok) {
        throw new Error((payload && payload.error) || `识别服务返回 ${res.statusCode}`);
      }
      const items: ResultItem[] = (payload.words || []).map((word, index) => ({
        key: `${word.line}-${index}`,
        line: word.line,
        textRaw: word.text_raw || '',
        text: word.text || word.text_raw || '',
        corrected: Boolean(word.corrected),
        confidence: Number(word.confidence) || 0,
        candidates: Array.isArray(word.candidates) ? word.candidates : [],
      }));
      const filtered = Number(payload.filtered_count) || 0;
      setResults(items);
      setFilteredCount(filtered);
      if (items.length === 0) {
        setError(
          filtered > 0
            ? `识别到的 ${filtered} 个结果都不像有效英文单词，已自动略去。可以在下方手动添加，或换「普通页面」/重拍再试。`
            : '没有识别到单词。可以换「普通页面」模式，或重新拍一张更清晰、更正的照片。',
        );
      }
    } catch (err) {
      const rawMessage = String(
        (err as { message?: string })?.message || (err as { errMsg?: string })?.errMsg || '',
      );
      if (
        rawMessage.includes('uploadFile:fail') ||
        rawMessage.includes('timeout') ||
        rawMessage.includes('network')
      ) {
        setError(
          `无法连接识别服务（${OCR_API_BASE}）。请先在电脑上启动 模型移交/代码/serve.py，并确认开发者工具已关闭域名校验。`,
        );
      } else {
        setError(rawMessage || '识别失败，请稍后重试');
      }
    } finally {
      setRecognizing(false);
    }
  };

  const updateText = (key: string, text: string) => {
    setResults((prev) =>
      prev.map((item) => (item.key === key ? { ...item, text, corrected: false } : item)),
    );
  };

  const applyText = (key: string, text: string) => {
    setResults((prev) =>
      prev.map((item) =>
        item.key === key ? { ...item, text, corrected: text !== item.textRaw } : item,
      ),
    );
  };

  const removeResult = (key: string) => {
    setResults((prev) => prev.filter((item) => item.key !== key));
  };

  // 手动补加没识别上的单词/词组，加入待保存列表，和识别结果一起保存到生词本
  const handleManualAdd = () => {
    const word = manualText.trim();
    if (!word) {
      Taro.showToast({ title: '请输入单词或词组', icon: 'none' });
      return;
    }
    if (results.some((item) => item.text.trim().toLowerCase() === word.toLowerCase())) {
      Taro.showToast({ title: '列表中已有这个词', icon: 'none' });
      return;
    }
    const item: ResultItem = {
      key: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      line: -1,
      textRaw: '',
      text: word,
      corrected: false,
      confidence: 1,
      candidates: [],
      manual: true,
    };
    setResults((prev) => [...prev, item]);
    setManualText('');
    Taro.showToast({ title: '已添加到列表', icon: 'none' });
  };

  const validCount = useMemo(() => results.filter((item) => item.text.trim()).length, [results]);
  const hasOcrResult = useMemo(() => results.some((item) => !item.manual), [results]);

  const handleSave = () => {
    const inputs = results
      .map((item) => ({
        word: item.text.trim(),
        raw: item.manual ? undefined : item.textRaw,
        corrected: !item.manual && item.corrected && item.text.trim() !== item.textRaw,
        confidence: item.manual ? undefined : item.confidence,
      }))
      .filter((item) => item.word);
    if (!inputs.length) {
      Taro.showToast({ title: '没有可保存的词', icon: 'none' });
      return;
    }
    const { added, skipped } = addNotebookWords(inputs);
    refreshNotebookCount();
    if (added > 0) {
      setSavedCount(added);
      Taro.showToast({
        title: skipped > 0 ? `新增 ${added} 张，${skipped} 张已存在` : `已保存 ${added} 张生词卡`,
        icon: 'none',
        duration: 2000,
      });
    } else {
      Taro.showToast({ title: '这些词已在生词本中', icon: 'none' });
    }
  };

  const serviceHost = OCR_API_BASE.replace(/^https?:\/\//, '');

  return (
    <View className={styles.page}>
      <View className={styles.masthead}>
        <Text className={styles.brand}>识词</Text>
        <View className={styles.mastRule} />
        <Text className={styles.mastLabel}>Scan</Text>
      </View>

      <View className={styles.head}>
        <Text className={styles.title}>拍照识词</Text>
        <Text className={styles.subtitle}>上传手写单词本照片，识别英文单词并整理成生词卡</Text>
      </View>

      <View className={styles.serviceLine}>
        <View
          className={classnames(
            styles.serviceDot,
            serviceOnline === true
              ? styles.serviceDotOn
              : serviceOnline === false
                ? styles.serviceDotOff
                : styles.serviceDotIdle,
          )}
        />
        <Text className={styles.serviceText}>
          {serviceOnline === true
            ? `识别服务在线 · ${serviceHost}`
            : serviceOnline === false
              ? `识别服务未连接 · 请先启动本地服务 ${serviceHost}`
              : '正在检查识别服务…'}
        </Text>
      </View>

      <View className={styles.notebookEntry} onClick={goNotebook}>
        <Text className={styles.notebookEntryLabel}>我的生词本</Text>
        <Text className={styles.notebookEntryHint}>
          {notebookCount > 0 ? `已保存 ${notebookCount} 张生词卡` : '还没有保存的生词卡'}
        </Text>
        <Text className={styles.notebookEntryArrow}>›</Text>
      </View>

      <View className={styles.layoutBlock}>
        <View className={styles.layoutHead}>
          <Text className={styles.layoutLabel}>版面模式</Text>
          <Text className={styles.layoutHint}>
            {layout === 'wordbook'
              ? '适合行首写英文、右侧写中文释义的单词本'
              : '适合普通单词表，每行可识别多个词'}
          </Text>
        </View>
        <View className={styles.segment}>
          {LAYOUTS.map((item) => (
            <View
              key={item.value}
              className={classnames(
                styles.segmentItem,
                layout === item.value && styles.segmentActive,
              )}
              onClick={() => changeLayout(item.value)}
            >
              <Text
                className={classnames(
                  styles.segmentText,
                  layout === item.value && styles.segmentTextActive,
                )}
              >
                {item.label}
              </Text>
            </View>
          ))}
        </View>
      </View>

      {!imagePath ? (
        <View className={styles.uploadCard}>
          <Text className={styles.uploadTitle}>上传单词本照片</Text>
          <Text className={styles.uploadHint}>
            一页约 25–27 行；行首写英文单词或词组，右侧写中文释义。横线本、蓝黑笔都可以，尽量拍正、拍清晰。
          </Text>
          <View className={styles.uploadActions}>
            <View className={styles.primaryBtn} onClick={() => pickImage('camera')}>
              <Text className={styles.primaryBtnText}>拍照</Text>
            </View>
            <View className={styles.ghostBtn} onClick={() => pickImage('album')}>
              <Text className={styles.ghostBtnText}>从相册选</Text>
            </View>
          </View>
          <Text className={styles.uploadFoot}>
            中文释义与中文手写暂不识别；人名、专有名词等识别结果可手动修改。
          </Text>
        </View>
      ) : (
        <View className={styles.previewBlock}>
          <View className={styles.previewHead}>
            <Text className={styles.previewLabel}>已选照片</Text>
            <Text className={styles.previewChange} onClick={() => pickImage('album')}>
              换一张
            </Text>
          </View>
          <View className={styles.previewFrame}>
            <Image className={styles.previewImage} src={imagePath} mode="aspectFit" />
          </View>
          <View className={styles.recognizeRow}>
            <View className={styles.ghostBtn} onClick={() => pickImage('camera')}>
              <Text className={styles.ghostBtnText}>重拍</Text>
            </View>
            <View
              className={classnames(
                styles.primaryBtn,
                styles.recognizeBtn,
                recognizing && styles.btnDisabled,
              )}
              onClick={handleRecognize}
            >
              <Text className={styles.primaryBtnText}>{recognizing ? '识别中…' : '开始识别'}</Text>
            </View>
          </View>
        </View>
      )}

      {recognizing && (
        <View className={styles.loadingCard}>
          <Text className={styles.loadingTitle}>正在切分与识别…</Text>
          <Text className={styles.loadingText}>
            自动找行、切词并逐词识别，单页通常需要几秒，请稍候。
          </Text>
        </View>
      )}

      {error && !recognizing && (
        <View className={styles.errorBox}>
          <Text className={styles.errorText}>{error}</Text>
        </View>
      )}

      {results.length > 0 && (
        <View className={styles.results}>
          <View className={styles.resultsHead}>
            <Text className={styles.resultsTitle}>{hasOcrResult ? '识别结果' : '待保存单词'}</Text>
            <Text className={styles.resultsMeta}>{results.length} WORDS</Text>
          </View>
          <Text className={styles.resultsHint}>
            点候选词替换，或直接在输入框里修改；识别错的可以点 × 移除。
          </Text>
          {filteredCount > 0 && (
            <Text className={styles.filteredNote}>
              已自动略去 {filteredCount} 个疑似无效词，没识别上的可在下方手动添加。
            </Text>
          )}

          {savedCount > 0 && (
            <View className={styles.savedNote}>
              <Text className={styles.savedNoteText}>已保存 {savedCount} 张生词卡</Text>
              <Text className={styles.savedNoteLink} onClick={goNotebook}>
                查看生词本 ›
              </Text>
            </View>
          )}

          {results.map((item, index) => {
            const text = item.text.trim();
            const lower = text.toLowerCase();
            const isPhrase = /\s/.test(text);
            const entry = text && !isPhrase ? libraryMap.get(lower) : undefined;
            const core = entry ? getCoreChunk(entry) : undefined;
            const lowConfidence = item.confidence < 0.6;
            const confPercent = Math.round(item.confidence * 100);

            const chips: CandidateChip[] = [];
            if (item.textRaw && item.textRaw !== item.text) {
              chips.push({ label: `原识别 ${item.textRaw}`, value: item.textRaw, raw: true });
            }
            item.candidates.forEach((cand) => {
              if (!cand.word) {
                return;
              }
              if (cand.word.toLowerCase() === lower) {
                return;
              }
              if (chips.some((chip) => chip.value.toLowerCase() === cand.word.toLowerCase())) {
                return;
              }
              chips.push({ label: cand.word, value: cand.word });
            });
            const showChips = chips.length > 0 && (item.corrected || lowConfidence || !entry);

            return (
              <View key={item.key} className={styles.resultItem}>
                <View className={styles.resultTop}>
                  <Text className={styles.resultIndex}>{String(index + 1).padStart(2, '0')}</Text>
                  <Input
                    className={styles.wordInput}
                    value={item.text}
                    maxlength={60}
                    placeholder="输入单词或词组"
                    placeholderClass={styles.inputPlaceholder}
                    onInput={(event) => updateText(item.key, event.detail.value)}
                  />
                  <Text
                    className={classnames(
                      styles.confTag,
                      !item.manual && lowConfidence && styles.confLow,
                    )}
                  >
                    {item.manual ? '手动' : `置信 ${confPercent}%`}
                  </Text>
                  <View className={styles.removeBtn} onClick={() => removeResult(item.key)}>
                    <Text className={styles.removeIcon}>×</Text>
                  </View>
                </View>

                <View className={styles.resultMeta}>
                  {!text ? (
                    <Text className={styles.metaMuted}>空内容不会保存</Text>
                  ) : entry ? (
                    <>
                      <Text className={styles.tagLib}>词库已收录</Text>
                      {core && (
                        <Text className={styles.metaText}>
                          {core.chunk} · {core.cn}
                        </Text>
                      )}
                    </>
                  ) : (
                    <>
                      <Text className={styles.tagOut}>{isPhrase ? '词组' : '词库未收录'}</Text>
                      <Text className={styles.metaText}>
                        {isPhrase ? '保存为词组生词卡' : '保存为生词卡，可继续修改'}
                      </Text>
                    </>
                  )}
                  {item.corrected && item.textRaw && item.text !== item.textRaw && (
                    <Text className={styles.metaCorrected}>已按词表纠正</Text>
                  )}
                </View>

                {showChips && (
                  <View className={styles.candidates}>
                    <Text className={styles.candLabel}>候选</Text>
                    {chips.map((chip) => (
                      <View
                        key={`${chip.value}-${chip.raw ? 'raw' : 'cand'}`}
                        className={classnames(styles.candChip, chip.raw && styles.candChipRaw)}
                        onClick={() => applyText(item.key, chip.value)}
                      >
                        <Text
                          className={classnames(styles.candText, chip.raw && styles.candRawText)}
                        >
                          {chip.label}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}

      <View className={styles.manualBlock}>
        <View className={styles.manualHead}>
          <Text className={styles.manualTitle}>手动添加</Text>
          <Text className={styles.manualHint}>没识别上的单词或词组，可以在这里补上</Text>
        </View>
        <View className={styles.manualRow}>
          <Input
            className={styles.manualInput}
            value={manualText}
            maxlength={60}
            placeholder="输入单词或词组"
            placeholderClass={styles.inputPlaceholder}
            confirmType="done"
            onInput={(event) => setManualText(event.detail.value)}
            onConfirm={handleManualAdd}
          />
          <View className={styles.manualBtn} onClick={handleManualAdd}>
            <Text className={styles.manualBtnText}>添加</Text>
          </View>
        </View>
      </View>

      {results.length > 0 && (
        <View className={styles.actionBar}>
          <View className={styles.actionInfo}>
            <Text className={styles.actionCount}>{validCount}</Text>
            <Text className={styles.actionHint}> 个词将存入生词本</Text>
          </View>
          <View
            className={classnames(styles.saveBtn, validCount === 0 && styles.saveBtnDisabled)}
            onClick={handleSave}
          >
            <Text className={styles.saveBtnText}>保存到生词本</Text>
          </View>
        </View>
      )}
    </View>
  );
};

export default ScanPage;
