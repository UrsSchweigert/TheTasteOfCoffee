// Writes docs/design/tutorial-texts-for-review.md from the tutorial contract files.
import { writeFileSync } from 'node:fs';
import { REVIEW_FILE, loadEnglishMethodLabels, renderReview } from '../lib/tutorial-review.mjs';
import { loadTutorialTexts, loadTutorials } from '../lib/tutorials.mjs';

writeFileSync(REVIEW_FILE, renderReview(loadTutorials(), loadTutorialTexts(), loadEnglishMethodLabels()));
console.log(`wrote ${REVIEW_FILE}`);
