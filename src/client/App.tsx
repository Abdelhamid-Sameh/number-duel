import { useEffect, useState } from "react";
import { normaliseCode } from "../shared/names";
import { dictionaries, firstLanguage, TextContext, type Language } from "./i18n";
import { navigate, usePath } from "./navigation";
import { Create } from "./pages/Create";
import { Home } from "./pages/Home";
import { RoomPage } from "./pages/RoomPage";
import { Solo } from "./pages/Solo";
import { isSoundOn, setSound } from "./sound";

function Page({ path }: { path: string }) {
  if (path === "/solo") return <Solo />;
  if (path === "/create") return <Create />;
  if (path.startsWith("/r/")) {
    const code = normaliseCode(path.slice(3));
    return code ? <RoomPage key={code} code={code} /> : <Home badCode />;
  }
  return <Home />;
}

export function App() {
  const path = usePath();
  const [language, setLanguage] = useState<Language>(firstLanguage);
  const [sound, setSoundState] = useState(isSoundOn);
  const text = dictionaries[language];

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
    document.title = text.title;
  }, [language, text]);

  const switchLanguage = () => {
    const next: Language = language === "en" ? "ar" : "en";
    localStorage.setItem("language", next);
    setLanguage(next);
  };
  const switchSound = () => {
    setSound(!sound);
    setSoundState(!sound);
  };

  return (
    <TextContext value={text}>
      <header>
        <div>
          <h1>
            <a
              href="/"
              onClick={(event) => {
                event.preventDefault();
                navigate("/");
              }}
            >
              {text.title}
            </a>
          </h1>
          <div className="row">
            <button onClick={switchSound} aria-pressed={sound}>
              {sound ? text.soundOn : text.soundOff}
            </button>
            <button onClick={switchLanguage} lang={language === "en" ? "ar" : "en"}>
              {text.otherLanguage}
            </button>
          </div>
        </div>
      </header>
      <Page path={path} />
    </TextContext>
  );
}
