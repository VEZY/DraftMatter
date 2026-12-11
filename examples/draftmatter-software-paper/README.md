# DraftMatter: make science reproducible and inspectable

Open this folder in DraftMatter Desktop, or choose **Try it** in DraftMatter to explore the same manuscript. Start with the two percentages in the abstract. Select either value to inspect the calculation, then open `data/outcomes.csv` in the file viewer to see which articles counted as a success.

The Methods describe how the three cells use the same CSV. The appendix contains the calculation for the in-text values. The Julia cell computes the percentages. The Python cell produces the outcome table and the R cell draws the figure. On a trusted desktop copy with the three runtimes configured, use **Run all cells** to rebuild the results. The table uses IPython and the figure uses the R package `svglite`.

The suggestion in Results and the comment on the denominator illustrate a scientific review. They are demonstration records. The project includes the published source of the counts in its bibliography. [Data and attribution](data/README.md)
