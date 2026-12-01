import { definePreset } from '@pandacss/dev'
import { buttonRecipe } from '../src/recipes/button'
import { editorialContentRecipe } from '../src/recipes/editorial-content'
import { infoboxContentRecipe } from '../src/recipes/infobox-content'
import { editorialFontSizes } from '../src/typography'

export const presetRepublik = definePreset({
  name: 'republik',
  conditions: {
    extend: {
      light: '[data-theme="light"] &',
      // Dark applies when an ancestor is `[data-theme="dark"]`, or when a
      // `data-force-theme="dark"` marker exists anywhere in the document — the
      // latter puts the whole app in dark mode and outranks a `[data-theme]` set
      // on `<html>` (e.g. by next-themes).
      dark: ':is([data-theme="dark"], :root:has([data-force-theme="dark"])) &',
      stateOpen: '&[data-state="open"]',
      stateClosed: '&[data-state="closed"]',
      canHover: '@media (hover: hover) and (pointer: fine)',
    },
  },
  globalCss: {
    html: {
      '--global-font-body': 'fonts.gtAmericaStandard',
      WebkitFontSmoothing: 'auto',
      MozOsxFontSmoothing: 'auto',
    },
  },
  // Useful for theme customization
  theme: {
    extend: {
      breakpoints: {
        sm: '375px',
        md: '768px',
        lg: '1025px',
        xlg: '1400px',
      },
      tokens: {
        colors: {
          neutral: {
            '50': { value: '#ffffff' },
            '950': { value: '#020202' },
          },
          white: { value: '#fff' },
          transparent: { value: 'transparent' },
          current: { value: 'currentColor' },
        },
        shadows: {
          sm: { value: '0 0 6px 0 rgba(0, 0, 0, 0.3)' },
          md: { value: '0 0 15px 0 rgba(0, 0, 0, 0.3)' },
          overlay: { value: 'rgba(0, 0, 0, 0.12) 0px -2px 15px -3px' },
        },
        gradients: {
          cutoffFade: {
            value:
              'linear-gradient(0deg, {colors.background} 0%, rgba(255,255,255,0) 100%)',
          },
        },
        sizes: {
          full: { value: '100%' },
          viewportWidth: { value: '100vw' },
          24: { value: '6rem' },
          narrow: { value: '30rem' },
          editorial: { value: '695px' },
          large: { value: '1035px' },
          shop: { value: '866px' },
          carousel: { value: '1300px' },
        },
        spacing: {
          0: { value: '0rem' },
          px: { value: '1px' },
          0.5: { value: '0.125rem' },
          1: { value: '0.25rem' },
          1.5: { value: '0.375rem' },
          2: { value: '0.5rem' },
          2.5: { value: '0.625rem' },
          3: { value: '0.75rem' },
          3.5: { value: '0.9375rem' },
          4: { value: '1rem' },
          5: { value: '1.25rem' },
          6: { value: '1.5rem' },
          8: { value: '2rem' },
          10: { value: '2.5rem' },
          12: { value: '3rem' },
          16: { value: '4rem' },
          20: { value: '5rem' },
          24: { value: '6rem' },
          32: { value: '8rem' },
          40: { value: '10rem' },
          48: { value: '12rem' },
          64: { value: '16rem' },
        },
        radii: {
          full: { value: '9999px' },
          sm: { value: '4px' },
          md: { value: '8px' },
          lg: { value: '16px' },
          xl: { value: '32px' },
        },
        fonts: {
          republikSerif: {
            value: 'RepublikSerif, Georgia, serif',
          },
          rubis: {
            value: 'Rubis, Georgia, Droid-Serif, serif',
          },
          gtAmericaStandard: {
            value:
              'GT-America-Standard, Helvetica-Neue, Arial, Roboto, sans-serif',
          },
          druk: {
            value: 'Druk, Helvetica-Neue, Arial, Roboto, sans-serif',
          },
        },
        fontWeights: {
          regular: { value: '400' },
          medium: { value: '500' },
          bold: { value: '700' },
          black: { value: '900' },
        },
        fontSizes: {
          xs: { value: '0.75rem' },
          s: { value: '0.875rem' },
          base: { value: '1rem' },
          l: { value: '1.125rem' },
          xl: { value: '1.25rem' },
          '2xl': { value: '1.5rem' },
          '3xl': { value: '2rem' },
          '4xl': { value: '3rem' },
          '8xl': { value: '6rem' },
          '16xl': { value: '12rem' },
        },
        lineHeights: {
          1: { value: 1 },
          normal: { value: 'normal' },
        },
        animations: {
          spin: { value: 'spin 1s linear infinite' },
          slideUp: { value: 'slideUp 300ms ease-in-out' },
          slideDown: { value: 'slideDown 300ms ease-in-out' },
          fadeIn: { value: 'fadeIn 300ms ease-in-out' },
          fadeOut: { value: 'fadeOut 300ms ease-in-out' },
          pulse: { value: 'pulse 2s 3' },
        },
      },
      semanticTokens: {
        colors: {
          text: {
            DEFAULT: {
              value: {
                base: '{colors.neutral.950}',
                _light: '{colors.neutral.950}',
                _dark: '{colors.neutral.50}',
              },
            },
            inverted: {
              value: {
                base: '{colors.neutral.50}',
                _light: '{colors.neutral.50}',
                _dark: '{colors.neutral.950}',
              },
            },
            white: {
              value: '{colors.neutral.50}',
            },
            black: {
              value: '{colors.neutral.950}',
            },
            marketingAccent: {
              value: '#FF6969',
            },
          },
          contrast: {
            value: {
              base: 'black',
              _light: 'black',
              _dark: 'white',
            },
          },
          background: {
            DEFAULT: {
              value: {
                base: 'white',
                _light: 'white',
                _dark: '#191919',
              },
            },
            overlay: {
              value: {
                base: 'white',
                _light: 'white',
                _dark: '#1F1F1F',
              },
            },
            alert: {
              value: { base: '#E4F5E1', _light: '#E4F5E1', _dark: '#144313' },
            },
            marketing: {
              value: {
                base: '#F2ECE6',
                _light: '#F2ECE6',
                _dark: '#2A2520',
              },
            },
            marketingSurface: {
              value: {
                base: 'white',
                _light: 'white',
                _dark: '#352F2A',
              },
            },
            marketingAlt: {
              value: '#E2FBA6',
            },
            marketingAccent: {
              value: '#FF9A82',
            },
            marketingAccentAlt: {
              value: '#FFA4DD',
            },
          },
          pageBackground: {
            value: {
              base: 'white',
              _light: 'white',
              _dark: '#191919',
            },
          },
          link: {
            value: {
              base: '#00AA00',
              _light: '#00AA00',
              _dark: '#00AA00',
            },
          },
          primary: {
            value: {
              base: '#00AA00',
              _light: '#00AA00',
              _dark: '#00AA00',
            },
          },
          primaryHover: {
            value: {
              base: '#008800',
              _light: '#008800',
              _dark: '#008800',
            },
          },
          overlay: {
            value: {
              base: 'rgba(0,0,0,0.2)',
              _light: 'rgba(0,0,0,0.2)',
              _dark: 'rgba(0,0,0,0.4)',
            },
          },
          overlaySubtle: {
            value: {
              base: 'rgba(0,0,0,0.1)',
              _light: 'rgba(0,0,0,0.1)',
              _dark: 'rgba(255,255,255,0.08)',
            },
          },
          overlayBlocking: {
            value: {
              base: 'rgba(0,0,0,0.7)',
              _light: 'rgba(0,0,0,0.7)',
              _dark: 'rgba(0,0,0,0.8)',
            },
          },
          error: {
            value: { base: '#dc2626', _light: '#dc2626', _dark: '#dc2626' },
          },
          divider: {
            value: {
              base: '#DBDCDD',
              _light: '#DBDCDD',
              _dark: '#4C4C4C',
            },
          },
          hover: {
            value: {
              base: '#F6F8F7',
              _light: '#F6F8F7',
              _dark: '#292929',
            },
          },
          disabled: {
            value: {
              base: '#B8BDC1',
              _light: '#B8BDC1',
              _dark: '#949494',
            },
          },
          textSoft: {
            value: {
              base: '#757575',
              _light: '#757575',
              _dark: '#A9A9A9',
            },
          },
        },
        sizes: {
          maxContentWidth: { value: '52rem' },
          content: {
            text: { value: '42rem' },
            narrow: { value: '27rem' },
          },
          header: {
            height: { value: { base: '48px', md: '60px' } },
            avatar: { value: { base: '26px', md: '32px' } },
            logoHeight: { value: { base: '23px', md: '28px' } },
          },
        },

        lineHeights: {
          pageNav: { value: '2.5rem' },
        },
        spacing: {
          '4-6': { value: { base: '1rem', md: '1.5rem' } },
          '4-8': { value: { base: '1rem', md: '2rem' } },
          '8-16': { value: { base: '2rem', md: '4rem' } },
          '16-32': { value: { base: '4rem', md: '8rem' } },
          '32-64': { value: { base: '8rem', md: '16rem' } },
          header: {
            height: { value: '{sizes.header.height}' },
            logoMargin: { value: { base: '12px 0', md: '15px 0' } },
          },
        },
        fontSizes: {
          'l-xl': {
            value: {
              base: '{fontSizes.l}',
              md: '{fontSizes.xl}',
            },
          },
        },
      },

      textStyles: {
        body: {
          description: 'Body text',
          value: {
            fontFamily: 'gtAmericaStandard',
          },
        },
        airy: {
          description: 'Airy body text',
          value: {
            fontFamily: 'gtAmericaStandard',
            fontSize: 'l',
            lineHeight: 1.4,
            '& b': {
              fontWeight: 500,
            },
          },
        },
        subtitleBold: {
          description: 'Bold sans serif subtitle',
          value: {
            fontFamily: 'gtAmericaStandard',
            fontWeight: 700,
            fontSize: 20,
            lineHeight: 1,
          },
        },
        editorialTitle: {
          value: {
            fontFamily: 'republikSerif',
            fontWeight: 'black',
            fontStyle: 'normal',
            fontSize: editorialFontSizes.editorialTitle,
            lineHeight: 1.1333,
            '& em': { fontStyle: 'normal' }, // Republik Serif doesn't have an italic style
          },
        },
        editorialLead: {
          value: {
            fontFamily: 'rubis',
            fontWeight: '400',
            fontStyle: 'normal',
            fontSize: editorialFontSizes.editorialLead,
            lineHeight: 1.5,
          },
        },
        editorialByline: {
          value: {
            fontFamily: 'gtAmericaStandard',
            fontWeight: '400',
            fontStyle: 'normal',
            fontSize: editorialFontSizes.editorialByline,
            lineHeight: 1.25,
          },
        },
        editorialHeading: {
          value: {
            fontFamily: 'gtAmericaStandard',
            fontWeight: '500',
            fontStyle: 'normal',
            fontSize: editorialFontSizes.editorialHeading,
          },
        },
        editorialParagraph: {
          value: {
            fontFamily: 'rubis',
            fontWeight: 400,
            fontStyle: 'normal',
            fontSize: editorialFontSizes.editorialParagraph,
            lineHeight: 1.6,
          },
        },
        editorialSubheading: {
          value: {
            fontFamily: 'rubis',
            fontWeight: 700,
            fontStyle: 'normal',
            fontSize: editorialFontSizes.editorialSubheading,
            lineHeight: 1.5,
          },
        },
        metaTitle: {
          value: {
            fontFamily: 'gtAmericaStandard',
            fontWeight: 'medium',
            fontStyle: 'normal',
            fontSize: editorialFontSizes.metaTitle,
            lineHeight: 1.1333,
            '& em': { fontStyle: 'normal' }, // Italic would be possible but we apply the same rule as editorialTitle text style
          },
        },
        metaSubheading: {
          value: {
            fontFamily: 'gtAmericaStandard',
            fontWeight: 'medium',
            fontStyle: 'normal',
            fontSize: editorialFontSizes.metaSubheading,
            lineHeight: 1.5,
          },
        },
        metaParagraph: {
          value: {
            fontFamily: 'gtAmericaStandard',
            fontWeight: 400,
            fontStyle: 'normal',
            fontSize: editorialFontSizes.metaParagraph,
            lineHeight: 1.6,
            '& strong': { fontWeight: 'medium' },
          },
        },
        caLead: {
          value: {
            fontFamily: 'gtAmericaStandard',
            fontWeight: 400,
            fontStyle: 'normal',
            fontSize: editorialFontSizes.editorialLead,
            lineHeight: 1.2,
          },
        },
        teaserTitle: {
          value: {
            fontFamily: 'republikSerif',
            fontWeight: 'black',
            fontStyle: 'normal',
            fontSize: { base: '3xl', md: '3rem' },
            lineHeight: 1.125,
            '& em': { fontStyle: 'normal' }, // Republik Serif doesn't have an italic style
          },
        },
        teaserLead: {
          value: {
            fontFamily: 'rubis',
            fontWeight: 'regular',
            fontStyle: 'normal',
            fontSize: { base: 'l', md: 'xl' },
            lineHeight: 1.375,
          },
        },
        teaserLeadSans: {
          value: {
            fontFamily: 'gtAmericaStandard',
            fontWeight: 'regular',
            fontStyle: 'normal',
            fontSize: { base: 'l', md: 'xl' },
            lineHeight: 1.375,
            '& strong': { fontWeight: 'medium' },
          },
        },
        teaserCredits: {
          value: {
            fontFamily: 'gtAmericaStandard',
            fontWeight: 'regular',
            fontStyle: 'normal',
            fontSize: 's',
            lineHeight: 1.375,
            '& strong': { fontWeight: 'medium' },
          },
        },
        sans: {
          value: {
            fontFamily: 'gtAmericaStandard',
            fontWeight: 'regular',
            fontStyle: 'normal',
            fontSize: 'base',
            lineHeight: 1.5,
            '& strong': { fontWeight: 'medium' },
          },
        },
        serif: {
          value: {
            fontFamily: 'rubis',
            fontWeight: 'regular',
            fontStyle: 'normal',
            fontSize: 'base',
            lineHeight: 1.5,
          },
        },
        h1Sans: {
          value: {
            fontFamily: 'gtAmericaStandard',
            fontWeight: 'medium',
            fontStyle: 'normal',
            fontSize: '3xl',
            lineHeight: 1.16667,
          },
        },
        h2Sans: {
          value: {
            fontFamily: 'gtAmericaStandard',
            fontWeight: 'medium',
            fontStyle: 'normal',
            fontSize: '2xl',
            lineHeight: 1.16667,
          },
        },
        h3Sans: {
          value: {
            fontFamily: 'gtAmericaStandard',
            fontWeight: 'medium',
            fontStyle: 'normal',
            fontSize: 'xl',
            lineHeight: 1.16667,
          },
        },
        h1Serif: {
          value: {
            fontFamily: 'rubis',
            fontWeight: 'bold',
            fontStyle: 'normal',
            fontSize: '3xl',
            lineHeight: 1.16667,
          },
        },
        h2Serif: {
          value: {
            fontFamily: 'rubis',
            fontWeight: 'bold',
            fontStyle: 'normal',
            fontSize: '2xl',
            lineHeight: 1.16667,
          },
        },
        h3Serif: {
          value: {
            fontFamily: 'rubis',
            fontWeight: 'bold',
            fontStyle: 'normal',
            fontSize: 'xl',
            lineHeight: 1.16667,
          },
        },

        // LEGACY
        serifTitle: {
          value: {
            fontFamily: 'republikSerif',
            fontWeight: 900,
            fontStyle: 'normal',
          },
        },
        serifRegular: {
          value: {
            fontFamily: 'rubis',
            fontWeight: 400,
            fontStyle: 'normal',
          },
        },
        serifItalic: {
          value: {
            fontFamily: 'rubis',
            fontWeight: 400,
            fontStyle: 'italic',
          },
        },
        serifBold: {
          value: {
            fontFamily: 'rubis',
            fontWeight: 700,
            fontStyle: 'normal',
          },
        },
        serifBoldItalic: {
          value: {
            fontFamily: 'rubis',
            fontWeight: 700,
            fontStyle: 'italic',
          },
        },
        sansSerifRegular: {
          value: {
            fontFamily: 'gtAmericaStandard',
            fontWeight: 400,
            fontStyle: 'normal',
          },
        },
        sansSerifItalic: {
          value: {
            fontFamily: 'gtAmericaStandard',
            fontWeight: 400,
            fontStyle: 'italic',
          },
        },
        sansSerifMedium: {
          value: {
            fontFamily: 'gtAmericaStandard',
            fontWeight: 500,
            fontStyle: 'normal',
          },
        },
        sansSerifBold: {
          value: {
            fontFamily: 'gtAmericaStandard',
            fontWeight: 700,
            fontStyle: 'normal',
          },
        },
        monospaceRegular: {
          value: {
            fontFamily: 'Menlo, Courier, monospace',
            fontWeight: 400,
            fontStyle: 'normal',
          },
        },
      },
    },

    recipes: {
      button: buttonRecipe,
      editorialContent: editorialContentRecipe,
      infoboxContent: infoboxContentRecipe,
    },

    keyframes: {
      radixCollapsibleSlideDown: {
        from: { height: 0 },
        to: { height: 'var(--radix-collapsible-content-height)' },
      },
      radixCollapsibleSlideUp: {
        from: { height: 'var(--radix-collapsible-content-height)' },
        to: { height: 0 },
      },
      progressGrow: {
        from: { width: 0 },
        to: { width: 'var(--progress-width)' },
      },
      spin: {
        from: { transform: 'rotate(0deg)' },
        to: { transform: 'rotate(360deg)' },
      },
      fadeIn: {
        from: { opacity: 0 },
        to: { opacity: 1 },
      },
      fadeOut: {
        from: { opacity: 1 },
        to: { opacity: 0 },
      },
      slideUp: {
        from: { transform: 'translateY(100%)' },
        to: { transform: 'translateY(0%)' },
      },
      slideDown: {
        from: { transform: 'translateY(0%)' },
        to: { transform: 'translateY(100%)' },
      },
      pulse: {
        '0%': { boxShadow: `0 0 0 0 rgba(255, 255, 255, 0.3)` },
        '70%': { boxShadow: `0 0 0 10px transparent` },
        '100%': { boxShadow: `0 0 0 0 transparent` },
      },
    },
  },
})
