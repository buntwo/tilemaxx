# Definition tooltip data

The bundled tables use Tilemaxx tile spellings. Corpus rates use the same buckets as English. Above one occurrence per million is **Common**, 0.3–1 per million is **Uncommon**, and lower or missing estimates are **Rare**.

| Language | Source | Processing and license |
| --- | --- | --- |
| Danish | [Danish Gigaword word frequencies by domain](https://huggingface.co/datasets/chcaa/dagw-word-frequencies-by-domain), Center for Humanities Computing Aarhus | Pooled the 694,340,965 observed tokens from domains marked CC0 in the dataset card. The included domains are `adl`, `botxt`, `cc`, `ep`, `ft`, `hest`, `naat`, `relig`, `retspraksis`, `skat`, `spont`, `synne`, `wiki`, `wikibooks`, and `wikisource`. |
| Dutch and German | Robyn Speer, [wordfreq 3.1.1](https://pypi.org/project/wordfreq/3.1.1/), large lists | Repacked and normalized the upstream Zipf scores under CC BY-SA 4.0. See the [upstream license and source credits](../../../public/dictionaries/WORDFREQ-NOTICE.md). |
| Bokmål | Knut Hofland, [Språkbanken Bokmål unigrams](https://www.nb.no/sprakbanken/ressurskatalog/en/oai-nb-no-sbr-12/), `1gram_nob_abc.zip` | Normalized word counts per 1.175 billion corpus tokens. CC0. |
| Nynorsk | Knut Hofland, [Språkbanken Nynorsk unigrams](https://www.nb.no/sprakbanken/ressurskatalog/en/oai-nb-no-sbr-8/), `1gram_nno_abc.zip` | Normalized word counts per 60 million corpus tokens. CC0. |
| Swedish | Niklas Zechner, [Flex](https://doi.org/10.23695/7kq9-6n10), December 2025 release | Equal-weight mean of the three published rates for novels, newspapers, and web forums. CC BY 4.0. |

## Optional German familiarity ratings

The [German Psycholinguistic Word Toolbox](https://doi.org/10.5334/joc.482) provides fine-tuned general familiarity estimates for research use. For a local research installation, export the workbook’s `Word` and `GPT_FAM_ft` columns as a UTF-8, tab-separated file and pack it into the installation’s data directory. Restart Tilemaxx after installing or replacing the file.

```sh
mkdir -p data/definitions
node --import tsx scripts/pack-definition-scores.ts de rating german-ratings.tsv data/definitions/familiarity-de.bin
```

Ratings use their original 1–7 units. Tilemaxx labels ratings of 6 and higher **Common**, 4 through below 6 **Uncommon**, and lower ratings **Rare**. A spelling without a rating uses Wordfreq when available. The German research file is separate from the bundled assets.
