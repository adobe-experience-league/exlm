import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeCourses, normalizePrimary } from '../../scripts/search-home/search-model.js';

const policy = {
  allowedContentHosts: ['experienceleague.adobe.com'],
  allowedMediaHosts: ['video.tv.adobe.com'],
};

test('deduplicates ten chunks from one page without inventing results', () => {
  const chunks = Array.from({ length: 10 }, (_, index) => ({
    chunk_id: `chunk-${index}`,
    source_url: `https://experienceleague.adobe.com/en/docs/aem/fragments#part-${index}`,
    title_text: 'Content fragments',
    text: `Passage ${index}`,
    layout_type: 'text',
  }));
  const result = normalizePrimary(chunks, policy);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].title, 'Content fragments');
  assert.deepEqual(result.videos, []);
});

test('retains product labels across passages and derives only verified destination types', () => {
  const result = normalizePrimary(
    [
      { source_url: 'https://experienceleague.adobe.com/en/docs/aem/start', product_labels: ['Experience Manager'] },
      {
        source_url: 'https://experienceleague.adobe.com/en/docs/aem/start#next',
        product_labels: ['Experience Manager Sites', 'Experience Manager'],
      },
      { source_url: 'https://experienceleague.adobe.com/en/docs/analytics-learn/tutorials/start' },
      { source_url: 'https://experienceleague.adobe.com/en/unknown' },
    ],
    policy,
  );
  assert.deepEqual(result.items[0].products, ['Experience Manager', 'Experience Manager Sites']);
  assert.equal(result.items[0].contentType, 'Documentation');
  assert.equal(result.items[1].contentType, 'Tutorial');
  assert.equal(result.items[2].contentType, null);
});

test('retains real chapter offsets without inventing videos for a page-only flag', () => {
  const result = normalizePrimary(
    [
      {
        chunk_id: 'chapter',
        source_url: 'https://experienceleague.adobe.com/en/docs/example',
        media_url: 'https://video.tv.adobe.com/v/123',
        title_text: 'Example',
        layout_type: 'video_chapter',
        media_start_seconds: 14,
        media_end_seconds: 30,
      },
      {
        chunk_id: 'page',
        source_url: 'https://experienceleague.adobe.com/en/docs/another',
        title_text: 'Another',
        has_video: true,
      },
    ],
    policy,
  );
  assert.equal(result.videos.length, 1);
  assert.deepEqual(result.videos[0].segments, [{ startSeconds: 14, endSeconds: 30 }]);
  assert.equal(result.items.length, 1);
});

test('retains video excerpts and merges returned product tags across duplicate passages', () => {
  const result = normalizePrimary(
    [
      {
        media_url: 'https://video.tv.adobe.com/v/123',
        text: '',
        product_labels: ['Experience Manager'],
        layout_type: 'video_chapter',
      },
      {
        media_url: 'https://video.tv.adobe.com/v/123/?t=20',
        text: 'Configure the SDK.',
        product_labels: ['Experience Manager', 'Analytics', '', 7],
        layout_type: 'video_chapter',
      },
      { media_url: 'https://video.tv.adobe.com/v/456', layout_type: 'video_chapter' },
    ],
    policy,
  );
  assert.equal(result.videos[0].description, 'Configure the SDK.');
  assert.deepEqual(result.videos[0].products, ['Experience Manager', 'Analytics']);
  assert.equal(result.videos[1].description, '');
  assert.deepEqual(result.videos[1].products, []);
});

test('fills missing video timing from duplicate passages without replacing known timing', () => {
  const result = normalizePrimary(
    [
      {
        media_url: 'https://video.tv.adobe.com/v/123',
        layout_type: 'video_chapter',
        media_start_seconds: 14,
      },
      {
        media_url: 'https://video.tv.adobe.com/v/123/?t=14',
        layout_type: 'video_chapter',
        duration_seconds: 120,
        media_start_seconds: 14,
        media_end_seconds: 30,
      },
      {
        media_url: 'https://video.tv.adobe.com/v/123',
        layout_type: 'video_chapter',
        duration_seconds: 180,
        media_start_seconds: 14,
        media_end_seconds: 45,
      },
    ],
    policy,
  );
  assert.deepEqual(
    { duration: result.videos[0].durationSeconds, segments: result.videos[0].segments },
    { duration: 120, segments: [{ startSeconds: 14, endSeconds: 30 }] },
  );
});

test('groups Adobe TV URL variants by video ID and merges chapters and facets', () => {
  const result = normalizePrimary(
    [
      {
        media_url: 'https://video.tv.adobe.com/v/123?quality=hd#first',
        title_text: 'Web SDK',
        layout_type: 'video_chapter',
        media_start_seconds: 10,
        media_end_seconds: 20,
        feature_labels: ['Implementation'],
      },
      {
        media_url: 'https://video.tv.adobe.com/v/123/?utm_source=search&t=30',
        title_text: 'A chapter with another title',
        layout_type: 'video_chapter',
        media_start_seconds: 30,
        media_end_seconds: 40,
        feature_labels: ['Configuration'],
        video_urls: ['https://video.tv.adobe.com/v/123?start=30'],
      },
      { media_url: 'https://video.tv.adobe.com/v/456', title_text: 'Web SDK', layout_type: 'video_chapter' },
    ],
    policy,
  );
  assert.equal(result.videos.length, 2);
  assert.equal(result.videos[0].id, 'https://video.tv.adobe.com/v/123');
  assert.equal(result.videos[0].videoUrl, 'https://video.tv.adobe.com/v/123?quality=hd#first');
  assert.deepEqual(result.videos[0].segments, [
    { startSeconds: 10, endSeconds: 20 },
    { startSeconds: 30, endSeconds: 40 },
  ]);
  assert.deepEqual(result.videos[0].facets.feature, ['Implementation', 'Configuration']);
  assert.equal(result.videos[1].id, 'https://video.tv.adobe.com/v/456', 'equal titles must not merge different videos');
});

test('rejects unsafe destinations and does not mislabel articles as courses', () => {
  const chunks = [
    { source_url: 'https://experienceleague.adobe.com.evil.example/en/courses/a/b', title_text: 'Bad' },
    { source_url: 'https://experienceleague.adobe.com/en/docs/aem/course-guide', title_text: 'Course guide' },
    { source_url: 'https://experienceleague.adobe.com/en/courses/a/b', title_text: 'Course' },
  ];
  const result = normalizeCourses(chunks, policy);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].title, 'Course');
  assert.ok(result.warnings > 0);
});

test('retains real single-slug course URLs and deduplicates their passages without admitting the course index', () => {
  const url = 'https://experienceleague.adobe.com/en/courses/administer-and-maintain-adobe-workfront-i';
  const result = normalizeCourses(
    [
      { source_url: url, title_text: 'Administer and maintain Adobe Workfront I', text: 'Course introduction' },
      {
        source_url: `${url}#overview`,
        title_text: 'Administer and maintain Adobe Workfront I',
        text: 'Another passage',
      },
      { source_url: 'https://experienceleague.adobe.com/en/courses/aem/fundamentals', title_text: 'Nested course' },
      { source_url: 'https://experienceleague.adobe.com/en/courses', title_text: 'Course index' },
      { source_url: 'https://experienceleague.adobe.com/en/docs/course-guide', title_text: 'Not a course' },
    ],
    policy,
  );
  assert.deepEqual(
    result.items.map((item) => item.url),
    [url, 'https://experienceleague.adobe.com/en/courses/aem/fundamentals'],
  );
  assert.equal(result.items[0].kind, 'course');
  assert.equal(result.items[0].description, 'Course introduction');
});

test('deduplicates course trailing-slash and tracking variants without merging equal titles at different URLs', () => {
  const url = 'https://experienceleague.adobe.com/en/courses/aem-sdk';
  const result = normalizeCourses(
    [
      { source_url: `${url}/?utm_source=search#overview`, title_text: 'AEM fundamentals', level_labels: ['Beginner'] },
      { source_url: url, title_text: 'AEM fundamentals', feature_labels: ['SDK'] },
      { source_url: 'https://experienceleague.adobe.com/en/courses/aem-other', title_text: 'AEM fundamentals' },
    ],
    policy,
  );
  assert.deepEqual(
    result.items.map((item) => item.url),
    [url, 'https://experienceleague.adobe.com/en/courses/aem-other'],
  );
  assert.deepEqual(result.items[0].facets.feature, ['SDK']);
  assert.deepEqual(result.items[0].facets.level, ['Beginner']);
});

test('groups matching course versions but preserves different products, levels and languages', () => {
  const first = 'https://experienceleague.adobe.com/en/courses/course-version-test';
  const second = 'https://experienceleague.adobe.com/en/courses/test-course-versioning';
  const course = {
    title_text: 'Author Edge Delivery Services Websites with Document Authoring',
    product_labels: ['Experience Manager Sites'],
    level_labels: ['Beginner'],
  };
  const result = normalizeCourses(
    [
      { ...course, source_url: first, text: 'First passage', feature_labels: ['authoring'] },
      {
        ...course,
        source_url: second,
        title_text: ' Author Edge Delivery Services Websites with Document  Authoring ',
        product_labels: ['experience manager sites '],
        level_labels: [' beginner '],
        text: 'Another passage',
        feature_labels: ['Edge Delivery Services'],
      },
      { ...course, source_url: `${second}/?utm_source=search#overview` },
      { ...course, source_url: first.replace('/en/', '/de/') },
      { ...course, source_url: `${second}-advanced`, level_labels: ['Advanced'] },
      { ...course, source_url: `${second}-other`, product_labels: ['Experience Manager Assets'] },
    ],
    policy,
  );
  assert.equal(result.items.length, 4, 'equivalent course versions must occupy one recommendation');
  assert.equal(result.items[0].url, first);
  assert.deepEqual(result.items[0].alternateUrls, [second], 'retain validated alternatives to recover a dead link');
  assert.deepEqual(result.items[0].facets.feature, ['authoring', 'Edge Delivery Services']);
});

test('preserves relevant segments returned with a video result', () => {
  const result = normalizePrimary(
    [
      {
        source_url: 'https://experienceleague.adobe.com/en/docs/example',
        media_url: 'https://video.tv.adobe.com/v/123',
        title_text: 'Example',
        layout_type: 'video_chapter',
        media_segments: [
          { title: 'First', start_seconds: 10, end_seconds: 20 },
          { title: 'Second', start_seconds: 30, end_seconds: 40 },
        ],
      },
    ],
    policy,
  );
  assert.deepEqual(result.videos[0].segments, [
    { startSeconds: 10, endSeconds: 20 },
    { startSeconds: 30, endSeconds: 40 },
  ]);
});

test('reports unsafe media even when its source page is valid', () => {
  const result = normalizePrimary(
    [
      {
        source_url: 'https://experienceleague.adobe.com/en/docs/example',
        video_urls: ['https://video.tv.adobe.com.evil.example/v/123'],
      },
    ],
    policy,
  );
  assert.equal(result.items.length, 1);
  assert.equal(result.videos.length, 0);
  assert.equal(result.warnings, 1);
});
