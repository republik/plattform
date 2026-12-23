import { defineRecipe } from '@pandacss/dev'

export const buttonRecipe = defineRecipe({
  className: 'button',
  description: 'Styles for the Button component',

  base: {
    display: 'inline-flex',
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: '5px',
    fontSize: 's',
    lineHeight: '1',
    fontWeight: 'medium',
    fontFamily: 'gtAmericaStandard',
    whiteSpace: 'nowrap',
    transitionProperty:
      'color, background-color, border-color, text-decoration-color, fill, stroke',
    transitionTimingFunction: 'in-out',
    transitionDuration: 'fast',
    cursor: 'pointer',
    borderColor: 'transparent',
    borderStyle: 'solid',
    borderWidth: '1px',
    '&:disabled:not([data-loading], [aria-busy="true"])': {
      opacity: '50%',
      cursor: 'default',
    },
    _loading: {
      cursor: 'default',
    },
  },
  variants: {
    variant: {
      default: {
        bg: 'contrast',
        color: 'text.inverted',
      },
      link: {
        bg: 'transparent',
        display: 'inline',
        color: 'current',
        fontWeight: 'inherit',
        fontSize: 'inherit',
        textDecoration: 'underline',
        whiteSpace: 'normal',
      },
      outline: {
        borderColor: 'current',
        bg: 'transparent',
      },
    },
    size: {
      default: {
        px: '6',
        py: '3',
      },
      small: {
        fontSize: 's',
        px: '4',
        py: '2',
      },
      large: {
        px: '6',
        py: '4',
      },
      full: {
        px: '6',
        py: '4',
        width: 'full',
      },
    },
  },
  compoundVariants: [
    {
      variant: 'link',
      size: 'default',
      css: {
        p: '0',
      },
    },
    {
      variant: 'link',
      size: 'full',
      css: {
        p: '0',
        width: 'auto',
      },
    },
  ],
  defaultVariants: {
    variant: 'default',
    size: 'default',
  },
  staticCss: [{ variant: ['*'], size: ['*'] }],
})
