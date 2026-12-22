import { expect, test } from '@playwright/test';
import { hydrated, open, signInAs } from './helpers';

/** Brief §30 E2E journeys that the web can run against the mock adapter today. */

test('registration → onboarding → personalized feed', async ({ page }) => {
  const unique = Date.now();
  await open(page, '/register');
  await page.getByLabel('Display name').fill('Robin Traveler');
  await page.getByLabel('Email').fill(`robin.${unique}@example.com`);
  await page.getByLabel('Date of birth').fill('1994-05-17');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page).toHaveURL(/\/onboarding/);
  await hydrated(page);
  await expect(page.getByText('Step 1 of 7')).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click(); // profile (name prefilled)
  await page.getByRole('button', { name: 'Skip' }).click(); // language
  await page.getByRole('button', { name: 'Photography' }).click(); // interests
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Skip' }).click(); // home country
  await page.getByRole('combobox', { name: 'Search a destination' }).fill('tok');
  await page.getByRole('option', { name: /Tokyo/ }).click();
  await expect(page.getByText('Your feed will focus on Tokyo.')).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Skip' }).click(); // location (never prompted silently)
  // Discovery step: off by default.
  await expect(page.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('button', { name: 'Start exploring' }).click();

  await expect(page).toHaveURL(/\/feed/);
  await hydrated(page);
  await expect(page.getByText('Showing Tokyo · your selected destination')).toBeVisible();
  await expect(page.getByRole('article').first()).toBeVisible();
});

test('underage registration is rejected before an account is created', async ({ page }) => {
  await open(page, '/register');
  await page.getByLabel('Display name').fill('Young Person');
  await page.getByLabel('Email').fill(`young.${Date.now()}@example.com`);
  await page.getByLabel('Date of birth').fill('2012-01-01');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('You must be at least 18 years old to join.')).toBeVisible();
  await expect(page).toHaveURL(/\/register/);
});

test('publishing a travel post', async ({ page }) => {
  await signInAs(page, /Yuki Tanaka/);
  await expect(page.getByText(/Showing Tokyo/)).toBeVisible();

  const text = `Matcha tasting in Asakusa ${Date.now()}`;
  await page.getByRole('button', { name: /Share a moment|Continue your draft/ }).click();
  await page.getByLabel('What’s happening?').fill(text);
  await expect(page.getByLabel('Who can see this?')).toHaveValue('followers');
  await page.getByRole('button', { name: 'Publish' }).click();

  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText(text)).toBeVisible();
});

test('a review needs a star rating, and shows its stars once published', async ({ page }) => {
  await signInAs(page, /Yuki Tanaka/);
  await page.getByRole('button', { name: /Share a moment|Continue your draft/ }).click();
  const text = `Sunset from Shibuya Sky ${Date.now()}`;
  await page.getByLabel('What’s happening?').fill(text);
  await page.getByLabel('Type', { exact: true }).selectOption('review');
  const publish = page.getByRole('button', { name: 'Publish' });
  await expect(page.getByText('Reviews need a rating from 1 to 5 stars.')).toBeVisible();
  await expect(publish).toBeDisabled();
  // Click the star (the label), as a person would; the radio itself is visually hidden.
  await page.locator('label').filter({ has: page.getByRole('radio', { name: '4 stars' }) }).click();
  await expect(page.getByRole('radio', { name: '4 stars' })).toBeChecked();
  await publish.click();
  await expect(page.getByRole('dialog')).toBeHidden();
  const article = page.getByRole('article').filter({ hasText: text });
  await expect(article.getByRole('img', { name: 'Rated 4 out of 5' })).toBeVisible();
});

test('a place recommendation needs a destination, and the default destination can be removed', async ({ page }) => {
  await signInAs(page, /Yuki Tanaka/);
  await page.getByRole('button', { name: /Share a moment|Continue your draft/ }).click();
  await page.getByLabel('What’s happening?').fill('Best ramen near the station');
  await page.getByLabel('Type', { exact: true }).selectOption('restaurant_recommendation');
  const publish = page.getByRole('button', { name: 'Publish' });
  await expect(publish).toBeEnabled(); // the browse destination (Tokyo) applies by default

  await page.getByRole('button', { name: 'Remove destination' }).click();
  await expect(page.getByText('This type of post needs a destination. Choose one above.')).toBeVisible();
  await expect(publish).toBeDisabled();

  await page.getByLabel('Type', { exact: true }).selectOption('tip');
  await expect(publish).toBeEnabled(); // a tip may be posted without a location
  await page.getByRole('button', { name: 'Discard draft' }).click();
});

test('blocking from a post, then unblocking in privacy settings', async ({ page }) => {
  // Lucas and the author he blocks are used by no other test: tests run in parallel against one mock server,
  // and a block removes follows both ways, which would reshuffle another persona's feed.
  await signInAs(page, /Lucas Almeida/);
  const article = page.getByRole('article').filter({ hasNotText: /Lucas Almeida|Noah Fischer|Yuki Tanaka|Amelia Clarke/ }).first();
  const labelId = await article.getAttribute('aria-labelledby');
  // textContent, not innerText: post cards use content-visibility: auto, so off-screen text is not rendered.
  const author = ((await page.locator(`[id="${labelId}"]`).textContent()) ?? '').trim();
  expect(author).not.toBe('');
  await article.getByLabel('More actions').click();
  await article.getByRole('button', { name: `Block ${author}`, exact: true }).click();
  await expect(page.getByRole('article', { name: author, exact: true })).toHaveCount(0);

  await page.goto('/settings');
  await hydrated(page);
  const blocked = page.getByRole('list', { name: 'Blocked accounts' });
  await expect(blocked.getByText(author, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: `Unblock ${author}` }).click();
  await expect(page.getByText('You haven’t blocked anyone.')).toBeVisible();
  await page.reload();
  await expect(page.getByText('You haven’t blocked anyone.')).toBeVisible();
});

test('browser notifications say plainly when the platform has no push key', async ({ page }) => {
  // The mock platform serves no VAPID key, so the switch must be off and disabled, never a fake "on".
  await signInAs(page, /Noah Fischer/);
  await page.goto('/settings');
  await hydrated(page);
  await expect(page.getByRole('heading', { name: 'Browser notifications' })).toBeVisible();
  const toggle = page.getByRole('switch', { name: /Notify me in this browser/ });
  await expect(toggle).toBeDisabled();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByText('Browser notifications aren’t available here yet.')).toBeVisible();
});

test('hiding a post from the feed keeps it hidden after a reload', async ({ page }) => {
  await signInAs(page, /Sofia Rossi/); // used by no other test (feedback changes this persona's feed)
  const article = page.getByRole('article').filter({ hasNotText: 'Sofia Rossi' }).first();
  const labelId = await article.getAttribute('aria-labelledby');
  const postId = labelId?.replace(/^post-|-author$/g, '') ?? '';
  expect(postId).not.toBe('');
  await article.getByLabel('More actions').click();
  await article.getByRole('button', { name: 'Hide post' }).click();
  await expect(page.locator(`article[aria-labelledby="${labelId}"]`)).toHaveCount(0);
  await page.reload();
  await hydrated(page);
  await expect(page.getByRole('article').first()).toBeVisible();
  await expect(page.locator(`article[aria-labelledby="${labelId}"]`)).toHaveCount(0);
});

test('sorting and filtering the feed is kept in the URL and can be cleared', async ({ page }) => {
  await signInAs(page, /Amelia Clarke/);
  await expect(page.getByRole('article').first()).toBeVisible();
  const filters = page.getByRole('region', { name: 'Sort and filter' });
  await filters.getByLabel('Sort').selectOption('recent');
  await expect(page).toHaveURL(/[?&]sort=recent/);
  await expect(page.getByRole('article').first()).toBeVisible();

  // A combination with no posts shows the filtered empty state, which offers to clear the filters.
  await filters.getByLabel('Type').selectOption('itinerary_summary');
  await filters.getByLabel('Language').selectOption('ja');
  await expect(page.getByText('No posts match these filters')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).first().click();
  await expect(page).not.toHaveURL(/sort=|type=|lang=/);
  await expect(page.getByRole('article').first()).toBeVisible();
});

test('a tag on a post filters the feed, and the filter can be removed', async ({ page }) => {
  await signInAs(page, /Amelia Clarke/);
  const tagLink = page.getByRole('article').first().getByRole('link', { name: /Show posts tagged #/ }).first();
  const tag = ((await tagLink.getAttribute('aria-label')) ?? '').replace('Show posts tagged #', '');
  await tagLink.click();
  await expect(page).toHaveURL(new RegExp(`[?&]tag=${encodeURIComponent(tag)}`));
  const chip = page.getByRole('button', { name: `Remove the #${tag} filter` });
  await expect(chip).toBeVisible();
  // textContent, not innerText: post cards use content-visibility: auto.
  for (const article of await page.getByRole('article').all()) {
    expect(await article.getByRole('list', { name: 'Tags' }).textContent()).toContain(`#${tag}`);
  }
  await chip.click();
  await expect(page).not.toHaveURL(/[?&]tag=/);
});

test('choosing a different reaction from the picker', async ({ page }) => {
  await signInAs(page, /Amelia Clarke/);
  const first = page.getByRole('article').first();
  await first.getByLabel('Choose a reaction').click(); // a <summary>, like “More actions”
  await first.getByRole('button', { name: /^Helpful \(\d+\)$/ }).click();
  await expect(first.getByRole('button', { name: 'Remove your Helpful reaction' })).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await hydrated(page);
  const again = page.getByRole('article').first();
  await expect(again.getByRole('button', { name: 'Remove your Helpful reaction' })).toBeVisible();
  await again.getByRole('button', { name: 'Remove your Helpful reaction' }).click();
  await expect(again.getByRole('button', { name: 'Like', exact: true })).toHaveAttribute('aria-pressed', 'false');
});

test('group and audio tour pages say plainly when the platform has none (no simulated groups)', async ({ page }) => {
  await signInAs(page, /Noah Fischer/);
  await page.goto('/groups/0193f1c2-0000-7000-8000-000000000001');
  await expect(page.getByRole('heading', { name: 'Travel groups aren’t available yet' })).toBeVisible();
  await page.goto('/tours/0193f1c2-0000-7000-8000-000000000001');
  await expect(page.getByRole('heading', { name: 'Audio tours aren’t available yet' })).toBeVisible();
});

test('reacting to a post is optimistic and persisted', async ({ page }) => {
  await signInAs(page, /Noah Fischer/);
  const first = page.getByRole('article').first();
  const like = first.getByRole('button', { name: 'Like' });
  const before = Number((await like.innerText()).replace(/\D/g, ''));
  await like.click();
  await expect(first.getByRole('button', { name: 'Remove like' })).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await hydrated(page);
  await expect(page.getByRole('article').first().getByRole('button', { name: 'Remove like' })).toBeVisible();
  const after = Number((await page.getByRole('article').first().getByRole('button', { name: 'Remove like' }).innerText()).replace(/\D/g, ''));
  expect(after).toBeGreaterThanOrEqual(before);
});
