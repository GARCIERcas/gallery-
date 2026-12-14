"""Optional end-to-end checks: npm run build && python tests/browser_smoke.py.

Requires Python Playwright and either CHROMIUM_PATH set or playwright install chromium.
Only starts and visits a localhost server with its own empty temporary database.
"""

from contextlib import contextmanager
import os
from pathlib import Path
import re
import secrets
import subprocess
import tempfile

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]


@contextmanager
def local_server():
    assert (ROOT / 'dist/index.html').is_file(), 'Run npm run build first'
    password = secrets.token_urlsafe(24)
    digest = subprocess.check_output(
        ['node', '--input-type=module', '-e',
         """import { hashPassword } from './server/security.mjs'
            import { readFileSync } from 'node:fs'
            console.log(await hashPassword(readFileSync(0, 'utf8')))"""],
        input=password, cwd=ROOT, text=True,
    ).strip()
    with tempfile.TemporaryDirectory(prefix='galerie-browser-') as tmp:
        env = {k: os.environ[k] for k in ('PATH', 'SystemRoot') if k in os.environ}
        env.update(HOST='127.0.0.1', PORT='0', NODE_ENV='test', DATA_DIR=tmp,
                   ADMIN_PASSWORD_HASH=digest, ORDERS_ENABLED='true', SEED_DEMO_DATA='true')
        proc = subprocess.Popen(['node', 'server/index.mjs'], cwd=ROOT, env=env,
                                text=True, stdout=subprocess.PIPE)
        try:
            for line in proc.stdout:
                match = re.search(r'http://127\.0\.0\.1:\d+', line)
                if match:
                    yield match.group(0), password
                    break
            else:
                raise RuntimeError('No listening URL from server')
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=4)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()


def fits(page):
    width, viewport = page.evaluate('() => [document.documentElement.scrollWidth, innerWidth]')
    assert width <= viewport + 1, (page.url, width, viewport)


def check(browser, url, password, width):
    context = browser.new_context(viewport={'width': width, 'height': 850}, locale='en-US')
    page = context.new_page()
    page.set_default_timeout(7000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    # Block any third-party resources, even if a future version adds an integration.
    context.route('**/*', lambda r: r.continue_() if r.request.url.startswith(url + '/') else r.abort())
    page.goto(url)
    response = context.request.get(url + '/api/catalog')
    assert response.ok
    art = next(a for a in response.json()['artworks'] if not a['sold'])
    card = page.locator('main a[href="#/art/' + art['id'] + '"]').first
    expect(card).to_be_visible()
    fits(page)
    page.get_by_role('button', name='Français', exact=True).click()
    expect(page.locator('html')).to_have_attribute('lang', 'fr')
    page.reload()
    expect(page.locator('html')).to_have_attribute('lang', 'fr')
    page.get_by_role('button', name='English', exact=True).click()
    search = page.get_by_role('searchbox')
    search.fill('Nonexistent-artwork-fixture')
    expect(page.get_by_text('No matching works')).to_be_visible()
    page.get_by_role('button', name='Clear filters').click()
    page.get_by_role('button', name='List view').click()
    fits(page)
    search.fill(art['title']['en'])
    card.click()
    expect(page.locator('main h1')).to_contain_text(art['title']['en'])
    page.get_by_role('button', name='View larger').click()
    expect(page.get_by_role('dialog')).to_be_visible()
    page.keyboard.press('Escape')
    expect(page.get_by_role('dialog')).to_have_count(0)
    fits(page)
    page.get_by_role('button', name='Add to cart').click()
    page.locator('main a[href="#/cart"]').first.click()
    page.reload()
    expect(page.locator('main')).to_contain_text(art['title']['en'])
    fits(page)
    page.locator('a[href="#/checkout"]').click()
    name = 'Test Collector ' + str(width)
    email = f'collector{width}@example.invalid'
    for field, value in [('name', name), ('email', email), ('tel', '+33123456789')]:
        page.locator(f'input[autocomplete="{field}"]').fill(value)
    page.get_by_role('radio', name=re.compile('Collect from')).check()
    page.get_by_role('checkbox').check()
    fits(page)
    with page.expect_response(url + '/api/orders') as submission:
        page.locator('form button[type="submit"]').click()
    assert submission.value.status == 201, submission.value.status
    number = submission.value.json()['order']['number']
    expect(page).to_have_url(url + '/#/order/' + number)
    expect(page.locator('main')).to_contain_text(number)
    stored = page.evaluate('() => JSON.stringify([localStorage, sessionStorage])')
    assert name not in stored and email not in stored
    fits(page)

    page.goto(url + '/admin')
    page.locator('input[type="password"]').fill(password)
    page.get_by_role('button', name='Sign in').click()
    expect(page.get_by_text(name, exact=True).first).to_be_visible()
    fits(page)
    page.get_by_text(name, exact=True).first.click()
    dialog = page.get_by_role('dialog')
    expect(dialog).to_contain_text(email)
    dialog.get_by_label('New status').select_option('confirmed')
    dialog.get_by_role('button', name='Apply status').click()
    expect(dialog).to_have_count(0)
    expect(page.locator('li').filter(has_text=name).get_by_text('Confirmed', exact=True)).to_be_visible()
    page.get_by_role('button', name=re.compile('Artworks')).click()
    expect(page.get_by_text(art['title']['en'], exact=True).first).to_be_visible()
    fits(page)
    # Add an artist, upload an image and explicitly publish the hidden draft.
    artist_id, work_id = f'artist-{width}', f'work-{width}'
    page.get_by_role('button', name='+ Add artist').click()
    for label, value in [('Reference', artist_id), ('Name', 'Studio Test'),
                         ('Year of birth', '1985'), ('Country (EN)', 'France'),
                         ('Country (FR)', 'France')]:
        dialog.get_by_label(label).fill(value)
    dialog.get_by_role('button', name='Add artist').click()
    expect(dialog).to_have_count(0)
    page.get_by_role('button', name='+ Add artwork').click()
    dialog.get_by_label('Reference').fill(work_id)
    dialog.get_by_role('combobox').select_option(artist_id)
    dialog.locator('input[type="file"]').set_input_files(ROOT / 'public/art/ochre-silence-s.webp')
    for label, value in [('Title (EN)', 'New painting'), ('Title (FR)', 'Nouvelle peinture'),
                         ('Medium (EN)', 'Oil'), ('Medium (FR)', 'Huile'),
                         ('Dimensions', '20 × 30 cm'), ('Price (€)', '450')]:
        dialog.get_by_label(label).fill(value)
    dialog.get_by_role('button', name='Create draft').click()
    hidden = dialog.get_by_label('Hidden')
    expect(hidden).to_be_checked()
    expect(hidden).to_be_enabled()
    assert work_id not in [a['id'] for a in context.request.get(url + '/api/catalog').json()['artworks']]
    hidden.uncheck()
    dialog.get_by_role('button', name='Save changes').click()
    expect(dialog).to_have_count(0)
    page.get_by_role('button', name='Sign out').click()
    expect(page.locator('input[type="password"]')).to_be_visible()
    page.goto(url + '/#/art/' + work_id)
    expect(page.locator('main h1')).to_contain_text('New painting')
    page.wait_for_function('() => document.querySelector("main img")?.naturalWidth > 0')
    assert not errors, errors
    context.close()
    print('Passed: storefront, checkout, admin and sign-out at', width, 'px')


if __name__ == '__main__':
    with local_server() as (origin, secret), sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
        try:
            for viewport in (390, 1440):
                check(chromium, origin, secret, viewport)
        finally:
            chromium.close()
