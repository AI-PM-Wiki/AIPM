"""Apply typography and discussion layout to book articles."""

from bs4 import BeautifulSoup


def on_page_content(html, page, **kwargs):
    if page.file.src_uri.startswith("system-design/"):
        html = f'<div class="book-original system-design">{html}</div>'
    document = BeautifulSoup(html, "html.parser")
    body = document.select_one(".book-original")
    if body is None:
        return html
    if "system-design" in body["class"]:
        for index, image in enumerate(body.select(":scope > p > img:only-child")):
            figure = image.parent
            figure.name = "figure"
            image["decoding"] = "async"
            if index:
                image["loading"] = "lazy"
            caption = document.new_tag("figcaption", attrs={"aria-hidden": "true"})
            caption.string = image["alt"]
            figure.append(caption)
    for paragraph in body.find_all("p", recursive=False):
        strong = paragraph.find("strong", recursive=False)
        if strong is None or len(paragraph.find_all(recursive=False)) != 1:
            continue
        if paragraph.get_text(strip=True) == strong.get_text(strip=True):
            classes = paragraph.get("class", [])
            if "book-emphasis-block" not in classes:
                paragraph["class"] = [*classes, "book-emphasis-block"]
    return str(document)


def on_post_page(output, page, **kwargs):
    if not page.file.src_uri.startswith(("product-manager/", "product-manager-tech/", "system-design/")):
        return output
    document = BeautifulSoup(output, "html.parser")
    credits = document.select_one(".page-copyright")
    if credits is not None:
        separator = credits.find_previous_sibling()
        if separator is not None and separator.name == "hr":
            separator.decompose()
        credits.decompose()
    copyright = document.select_one(".md-copyright__highlight")
    if copyright is not None:
        copyright.decompose()
    return str(document)
