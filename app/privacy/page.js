"use client"

import { useLanguage } from "@/contexts/LanguageContext"

const EMAIL = "hanumantmarble@rediffmail.com"

// Every line here describes what the code does. Change the page with the code:
// lib/analytics.mjs, components/ui/product-form.jsx, lib/auth.js, lib/whatsapp.js.
const TEXT = {
  en: {
    title: "Privacy",
    intro: "This page explains what Hanumant Marble keeps about you when you use this website or buy from us, why we keep it, and what you can ask us to do.",
    updated: "Last updated: December 2026",
    sections: [
      {
        title: "When you look around the site",
        body: [
          "We use Google Analytics to learn how many people visit and what they look at. It uses cookies and tells us which pages were opened, your approximate city, your type of phone or computer, how you found us, and whether a WhatsApp, call, email or quote button was tapped.",
          "We do not send Google what you type in our quote form. Analytics does not run on the sign-in page or on invoice links we send you.",
          "Like most websites, our hosting company also receives your IP address and browser type when a page loads.",
        ],
      },
      {
        title: "What stays in your browser",
        body: ["Your cart, wishlist, Glass Villa designs, language and light or dark setting are saved on your own device. We see your cart or design only if you send it to us."],
      },
      {
        title: "When you ask for a quote or place an order",
        body: ["The quote form and cart open your own WhatsApp or email app with the message filled in. The website does not keep a copy. We receive your details only when you press send, and we use them to reply to you."],
      },
      {
        title: "If you sign in",
        body: ["We keep your name, email address and, if you sign in with Google or GitHub, your profile picture. We also keep the IP address and browser used for each sign-in, for security."],
      },
      {
        title: "When you buy from us",
        body: [
          "For estimates, invoices and delivery we keep your name, phone number, address, GST number if you give one, what you bought and what you paid.",
          "For a large advance payment we may note your PAN, or only the last four digits of your Aadhaar.",
          "We may send your invoice to you as a PDF on WhatsApp, and we note when it was sent and to which number. Invoices sent earlier as a private link stop opening after 30 days, and we can see whether that link was opened.",
        ],
      },
      {
        title: "Who else handles it",
        body: [
          "We do not sell your information. We share only what is needed with the companies that run our website and records (such as Google, Netlify and Neon), with WhatsApp when we message you there, with transporters who deliver your goods, and with our accountants and government departments where tax law requires it.",
          "Some of these companies store information outside India.",
        ],
      },
      {
        title: "How long we keep it",
        body: ["Invoices and accounts are kept for as long as tax law requires. Google Analytics cookies last up to two years unless you clear them. What is saved in your browser stays until you clear it."],
      },
      {
        title: "Your choices",
        body: [
          "You can clear or block cookies in your browser. You will still be able to look around the site.",
          "You can ask us what we hold about you, and ask us to correct or delete it. We may have to keep invoices that the law requires.",
        ],
        links: [
          ["https://tools.google.com/dlpage/gaoptout", "Turn off Google Analytics in your browser"],
          ["https://policies.google.com/technologies/partner-sites", "How Google uses this information"],
        ],
      },
    ],
    contact: "Contact us",
    contactBody: "For any question, request or complaint about your information, write to us, call us or visit us:",
    address: "Hanumant Marble, Plot No. 10, CP/7, Tedhi Pulia Ring Road, Sector 10, Lucknow, Uttar Pradesh 226022",
    changes: "If we change how we use your information, we will update this page.",
  },
  hi: {
    title: "आपकी निजता",
    intro: "जब आप यह वेबसाइट देखते हैं या हमसे सामान खरीदते हैं, तो हनुमंत मार्बल आपकी कौन-सी जानकारी रखता है, क्यों रखता है और आप हमसे क्या करने को कह सकते हैं, यह सब यहाँ बताया गया है।",
    updated: "पिछला बदलाव: दिसंबर 2026",
    sections: [
      {
        title: "जब आप वेबसाइट देखते हैं",
        body: [
          "कितने लोग वेबसाइट पर आते हैं और क्या देखते हैं, यह जानने के लिए हम Google Analytics का इस्तेमाल करते हैं। यह कुकीज़ का इस्तेमाल करता है। इससे हमें पता चलता है कि कौन-से पेज खुले, आप लगभग किस शहर से हैं, फ़ोन या कंप्यूटर कैसा है, आप हम तक कैसे पहुँचे, और WhatsApp, कॉल, ईमेल या कोटेशन का बटन दबाया गया या नहीं।",
          "कोटेशन फ़ॉर्म में आप जो लिखते हैं, वह हम Google को नहीं भेजते। साइन-इन पेज और आपको भेजे गए इनवॉइस लिंक पर Analytics नहीं चलता।",
          "ज़्यादातर वेबसाइटों की तरह, पेज खुलने पर आपका IP पता और ब्राउज़र का प्रकार हमारी होस्टिंग कंपनी तक भी पहुँचता है।",
        ],
      },
      {
        title: "जो आपके ब्राउज़र में ही रहता है",
        body: ["आपका कार्ट, विशलिस्ट, ग्लास विला के डिज़ाइन, भाषा और लाइट या डार्क सेटिंग आपके अपने फ़ोन या कंप्यूटर में सेव होती है। आपका कार्ट या डिज़ाइन हमें तभी दिखता है जब आप उसे हमें भेजते हैं।"],
      },
      {
        title: "जब आप कोटेशन माँगते हैं या ऑर्डर देते हैं",
        body: ["कोटेशन फ़ॉर्म और कार्ट आपका अपना WhatsApp या ईमेल ऐप खोलते हैं, जिसमें संदेश पहले से लिखा होता है। वेबसाइट इसकी कॉपी नहीं रखती। आपकी जानकारी हमें तभी मिलती है जब आप संदेश भेजते हैं, और हम उसका इस्तेमाल आपको जवाब देने के लिए करते हैं।"],
      },
      {
        title: "अगर आप साइन इन करते हैं",
        body: ["हम आपका नाम और ईमेल पता रखते हैं। अगर आप Google या GitHub से साइन इन करते हैं, तो आपकी प्रोफ़ाइल फ़ोटो भी रखते हैं। सुरक्षा के लिए हम हर साइन-इन का IP पता और ब्राउज़र भी दर्ज करते हैं।"],
      },
      {
        title: "जब आप हमसे खरीदते हैं",
        body: [
          "एस्टिमेट, इनवॉइस और डिलीवरी के लिए हम आपका नाम, फ़ोन नंबर, पता, GST नंबर (अगर आप दें), खरीदे गए सामान और भुगतान की जानकारी रखते हैं।",
          "बड़ी एडवांस रकम के लिए हम आपका PAN या आधार के केवल आखिरी चार अंक दर्ज कर सकते हैं।",
          "हम आपका इनवॉइस WhatsApp पर PDF के रूप में भेज सकते हैं, और दर्ज करते हैं कि वह कब और किस नंबर पर भेजा गया। पहले निजी लिंक से भेजे गए इनवॉइस 30 दिन बाद खुलना बंद हो जाते हैं, और हमें पता चलता है कि वह लिंक खोला गया या नहीं।",
        ],
      },
      {
        title: "यह जानकारी और किसके पास जाती है",
        body: [
          "हम आपकी जानकारी बेचते नहीं हैं। हम केवल ज़रूरी जानकारी इनके साथ साझा करते हैं: हमारी वेबसाइट और रिकॉर्ड चलाने वाली कंपनियाँ (जैसे Google, Netlify और Neon), WhatsApp (जब हम आपको वहाँ संदेश भेजते हैं), आपका सामान पहुँचाने वाले ट्रांसपोर्टर, और टैक्स कानून के अनुसार हमारे अकाउंटेंट और सरकारी विभाग।",
          "इनमें से कुछ कंपनियाँ जानकारी भारत के बाहर रखती हैं।",
        ],
      },
      {
        title: "हम इसे कब तक रखते हैं",
        body: ["इनवॉइस और हिसाब-किताब उतने समय तक रखे जाते हैं, जितना टैक्स कानून में ज़रूरी है। Google Analytics की कुकीज़ दो साल तक रह सकती हैं, जब तक आप उन्हें हटा न दें। ब्राउज़र में सेव जानकारी तब तक रहती है, जब तक आप उसे न हटाएँ।"],
      },
      {
        title: "आप क्या कर सकते हैं",
        body: [
          "आप अपने ब्राउज़र में कुकीज़ हटा या रोक सकते हैं। आप वेबसाइट फिर भी देख पाएँगे।",
          "आप हमसे पूछ सकते हैं कि हमारे पास आपकी कौन-सी जानकारी है, और उसे ठीक करने या हटाने को कह सकते हैं। जो इनवॉइस कानून के अनुसार रखने ज़रूरी हैं, उन्हें हमें रखना पड़ सकता है।",
        ],
        links: [
          ["https://tools.google.com/dlpage/gaoptout", "अपने ब्राउज़र में Google Analytics बंद करें"],
          ["https://policies.google.com/technologies/partner-sites", "Google इस जानकारी का इस्तेमाल कैसे करता है"],
        ],
      },
    ],
    contact: "हमसे संपर्क करें",
    contactBody: "अपनी जानकारी से जुड़े किसी भी सवाल, अनुरोध या शिकायत के लिए हमें लिखें, फ़ोन करें या हमारे यहाँ आएँ:",
    address: "हनुमंत मार्बल, प्लॉट नं. 10, CP/7, टेढ़ी पुलिया रिंग रोड, सेक्टर 10, लखनऊ, उत्तर प्रदेश 226022",
    changes: "अगर जानकारी के इस्तेमाल का हमारा तरीका बदलता है, तो हम यह पेज बदल देंगे।",
  },
}

const LINK = "underline underline-offset-4 hover:text-primary [overflow-wrap:anywhere]"

export default function Privacy() {
  const { language } = useLanguage()
  const text = TEXT[language] || TEXT.en
  return (
    <article className="mx-auto max-w-2xl px-5 py-14 leading-relaxed md:py-20">
      <h1 className="text-4xl md:text-5xl">{text.title}</h1>
      <p className="mt-5 text-lg text-muted-foreground">{text.intro}</p>
      <p className="mt-3 text-sm text-muted-foreground">{text.updated}</p>
      {text.sections.map((section) => (
        <section key={section.title} className="mt-10 space-y-3">
          <h2 className="text-2xl">{section.title}</h2>
          {section.body.map((line) => <p key={line}>{line}</p>)}
          {section.links && (
            <ul className="space-y-2">
              {section.links.map(([href, label]) => (
                <li key={href}><a className={LINK} href={href} target="_blank" rel="noreferrer">{label}</a></li>
              ))}
            </ul>
          )}
        </section>
      ))}
      <section className="mt-10 space-y-3">
        <h2 className="text-2xl">{text.contact}</h2>
        <p>{text.contactBody}</p>
        <address className="space-y-2 not-italic">
          <p><a className={LINK} href={`mailto:${EMAIL}`}>{EMAIL}</a></p>
          <p><a className={LINK} href="tel:+919415089051">+91 94150 89051</a></p>
          <p>{text.address}</p>
        </address>
        <p className="pt-3 text-muted-foreground">{text.changes}</p>
      </section>
    </article>
  )
}
