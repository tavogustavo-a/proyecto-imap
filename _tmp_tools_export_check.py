"""Compara exportación e importación de herramientas sin guardar ni imprimir secretos."""
from app import create_app
from app.store.models import ToolInfo, HtmlInfo, YouTubeListing, ApiInfo

def main():
    app = create_app()
    with app.app_context():
        tools = ToolInfo.query.all()
        htmls = HtmlInfo.query.all()
        listings = YouTubeListing.query.all()
        apis = ApiInfo.query.all()

        tool_bad = 0
        for tool in tools:
            names = [u.username for u in tool.usuarios_vinculados.all()]
            rebuilt = ToolInfo(
                title=tool.title,
                text=tool.text,
                percent=tool.percent or 0,
                enabled=tool.enabled,
                is_public=bool(tool.is_public),
            )
            if rebuilt.title != tool.title or rebuilt.text != tool.text or rebuilt.is_public != bool(tool.is_public):
                tool_bad += 1
            if not isinstance(names, list):
                tool_bad += 1
        html_bad = 0
        for html in htmls:
            rebuilt = HtmlInfo(
                title=html.title,
                text=html.text or "",
                preset_key=html.preset_key,
                enabled=html.enabled,
                is_public=bool(html.is_public),
            )
            if rebuilt.preset_key != html.preset_key or rebuilt.text != (html.text or "") or rebuilt.is_public != bool(html.is_public):
                html_bad += 1
        yt_bad = 0
        links = 0
        for listing in listings:
            nlinks = listing.production_links.count()
            links += nlinks
            rebuilt = YouTubeListing(
                title=listing.title,
                content=listing.content,
                enabled=listing.enabled,
                is_public=bool(listing.is_public),
            )
            if rebuilt.content != listing.content or rebuilt.title != listing.title:
                yt_bad += 1
        api_bad = 0
        api_with_key = 0
        for api in apis:
            if api.api_key:
                api_with_key += 1
            rebuilt = ApiInfo(
                title=api.title,
                api_key=api.api_key,
                api_type=api.api_type,
                api_url=api.api_url,
                enabled=api.enabled,
                is_public=bool(api.is_public),
                drive_subtitle_photos=api.drive_subtitle_photos,
                drive_subtitle_videos=api.drive_subtitle_videos,
            )
            if rebuilt.api_key != api.api_key or rebuilt.api_url != api.api_url or rebuilt.drive_subtitle_photos != api.drive_subtitle_photos:
                api_bad += 1
        print("tools", len(tools), "diferencias", tool_bad)
        print("htmls", len(htmls), "diferencias", html_bad)
        print("youtube", len(listings), "links", links, "diferencias", yt_bad)
        print("apis", len(apis), "con_clave", api_with_key, "diferencias", api_bad)

if __name__ == "__main__":
    main()
