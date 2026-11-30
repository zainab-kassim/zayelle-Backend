import { supabaseAdmin } from '../config/supabaseAdmin';
import { Request, Response } from 'express';
import { getCachedRates } from '../utils/getCachedRates';
import { getRate } from '../utils/getRate';
import logger from '../middleware/logger';
import { AuthErrorCode } from '../constants/authErrorCodes';

// some products (e.g. Floreal) price differently per size — size_prices
// overrides the base price for a matching size, otherwise falls back to it
function resolvePrice(
  product: { price: number; size_prices?: Record<string, number> | null },
  size: string,
): number {
  return product.size_prices?.[size] ?? product.price;
}

type Measurement = 'bust' | 'waist' | 'hip' | 'length';

// made-to-measure pieces can't be cut without these. Floreal needs bust, waist,
// hip and length; skirts only sit on the waist and hips; Luxe Weave is cut to length
const MEASUREMENTS_BY_SLUG: Record<string, Measurement[]> = {
  'zayelle-rosette-fringe-skirt': ['waist', 'hip'],
  'zayelle-luxe-weave': ['length'],
  'zayelle-luxe-weave-1': ['length'],
};

function requiredMeasurements(
  slug: string | null,
  collectionSlug: string | undefined,
): Measurement[] {
  if (slug && MEASUREMENTS_BY_SLUG[slug]) return MEASUREMENTS_BY_SLUG[slug];
  if (collectionSlug === 'floreal-collection')
    return ['bust', 'waist', 'hip', 'length'];
  return [];
}

export const addtocart = async (req: Request, res: Response) => {
  if (!req.user || !req.user.id) {
    return res.status(401).json({
      message: 'Unauthorized',
      code: AuthErrorCode.TOKEN_EXPIRED,
    });
  }
  const userid = req.user.id;
  const currency = req.currency;
  const rates = await getCachedRates();
  const rate = getRate(rates, currency);

  const { productid, quantity, size, measurements } = req.body;

  const { data: product, error: productError } = await supabaseAdmin
    .from('products')
    .select('slug, price, quantity, size_prices, collections(slug)')
    .eq('id', productid)
    .eq('is_active', true) // hidden products can't be added
    .single();

  if (productError) {
    logger.error({ productError }, 'invalid product');
    return res.status(404).json({ message: 'invalid product' });
  }

  if (product.quantity <= 0) {
    return res.status(400).json({ message: 'This item is sold out' });
  }

  const collection = Array.isArray(product.collections)
    ? product.collections[0]
    : product.collections;
  const required = requiredMeasurements(product.slug, collection?.slug);
  if (required.some((field) => !measurements?.[field])) {
    const names = required.map((f) => f[0].toUpperCase() + f.slice(1));
    return res.status(400).json({
      message: `${names.join(', ')} measurements are required for this item`,
    });
  }

  const unitprice = resolvePrice(product, size);

  const { data: existingcart } = await supabaseAdmin
    .from('carts')
    .select()
    .eq('user_id', userid)
    .select()
    .single();

  if (existingcart) {
    const { data: existingcartitems, error: existingcartitemserror } =
      await supabaseAdmin
        .from('cart_items')
        .select()
        .eq('cart_id', existingcart.id)
        .eq('product_id', productid)
        .eq('size', size)
        .single();

    if (existingcartitemserror && existingcartitemserror.code !== 'PGRST116') {
      logger.error(
        { existingcartitemserror },
        'Error checking existing cart items',
      );
      return res.status(500).json({
        message: 'Error checking existing cart items',
      });
    }

    if (existingcartitems) {
      const updatedQuantity = existingcartitems.quantity + 1;
      const updatedPrice = unitprice * updatedQuantity;

      const { data: updatedCartItem, error: updateCartItemError } =
        await supabaseAdmin
          .from('cart_items')
          .update({
            quantity: updatedQuantity,
            price: updatedPrice,
            // overwrite with the latest submission rather than silently
            // keep a stale set from the first add
            ...(measurements ? { measurements } : {}),
          })
          .select('id,quantity, price')
          .eq('id', existingcartitems.id)
          .single();

      if (updateCartItemError || !updatedCartItem) {
        logger.error(
          { updateCartItemError },
          'Error updating cart item quantity',
        );
        return res.status(500).json({
          message: 'Error updating cart item quantity',
        });
      }

      return res.status(200).json({
        message: 'Cart item quantity updated successfully',
        updatedCartItem,
        localprice: updatedCartItem.price * rate,
        currency,
      });
    }

    const { data: cartitem, error: cartitemerror } = await supabaseAdmin
      .from('cart_items')
      .insert({
        cart_id: existingcart.id,
        product_id: productid,
        quantity,
        price: unitprice * quantity,
        size,
        unitprice,
        measurements: measurements ?? null,
      })
      .select(`id,product_id(name,slug,image), quantity, price, size`)
      .single();

    if (cartitemerror || !cartitem) {
      logger.error({ cartitemerror }, 'Error adding item to cart');
      return res.status(500).json({ message: 'Error adding item to cart' });
    }

    return res.status(200).json({
      message: 'Item added to cart successfully',
      cartitem,
      localprice: cartitem.price * rate,
      currency,
    });
  }

  const { data: newcart, error: newcarterror } = await supabaseAdmin
    .from('carts')
    .insert({
      user_id: userid,
    })
    .select('id')
    .single();

  if (newcarterror || !newcart) {
    logger.error({ newcarterror }, 'Error creating new cart');
    return res
      .status(500)
      .json({ message: 'Error creating new cart', newcart });
  }

  const { data: cartitem, error: cartitemerror } = await supabaseAdmin
    .from('cart_items')
    .insert({
      cart_id: newcart.id,
      product_id: productid,
      quantity,
      price: unitprice * quantity,
      size,
      unitprice,
      measurements: measurements ?? null,
    })
    .select(`id,product_id(name,slug,image), quantity, price, size`)
    .single();

  if (cartitemerror || !cartitem) {
    logger.error({ cartitemerror }, 'Error adding item to new cart');
    return res.status(500).json({ message: 'Error adding item to new cart' });
  }

  return res.status(200).json({
    message: 'Item added to new cart successfully',
    cartitem,
    localprice: parseFloat((cartitem.price * rate).toFixed(2)),
    currency,
  });
};

export const updatecartquantity = async (req: Request, res: Response) => {
  if (!req.user || !req.user.id) {
    return res.status(401).json({
      message: 'Unauthorized',
      code: AuthErrorCode.TOKEN_EXPIRED,
    });
  }

  const user_id = req.user.id;
  const currency = req.currency;
  const rates = await getCachedRates();
  const rate = getRate(rates, currency);

  const { cartitemid, quantity } = req.body;
  const { data: existingCartItem, error: existingCartItemError } =
    await supabaseAdmin
      .from('cart_items')
      .select('id, unitprice, carts!inner(user_id)')
      .eq('id', cartitemid)
      .eq('carts.user_id', user_id)
      .single();

  if (existingCartItemError || !existingCartItem) {
    logger.error({ existingCartItemError }, 'Cart item not found');
    return res.status(404).json({ message: 'Cart item not found' });
  }

  const newPrice = existingCartItem.unitprice * quantity;

  const { data: updatedCartItem, error: updateCartItemError } =
    await supabaseAdmin
      .from('cart_items')
      .update({ quantity, price: newPrice })
      .eq('id', cartitemid)
      .select('id, quantity, price')
      .single();

  if (updateCartItemError || !updatedCartItem) {
    logger.error({ updateCartItemError }, 'Error updating cart item quantity');
    return res.status(500).json({
      message: 'Error updating cart item quantity',
    });
  }

  return res.status(200).json({
    message: 'quantity updated successfully',
    updatedCartItem,
    localprice: parseFloat((updatedCartItem.price * rate).toFixed(2)),
    currency,
  });
};

export const deletecartitem = async (req: Request, res: Response) => {
  if (!req.user || !req.user.id) {
    return res.status(401).json({
      message: 'Unauthorized',
      code: AuthErrorCode.TOKEN_EXPIRED,
    });
  }

  const cartitemid = req.params.id;

  const { data: cart, error: carterror } = await supabaseAdmin
    .from('carts')
    .select('id')
    .eq('user_id', req.user.id)
    .single();

  if (carterror || !cart) {
    logger.error({ carterror }, 'Cart not found');
    return res.status(404).json({ message: 'Cart not found' });
  }

  const { data: deletedcartitem, error: deletedcartitemerror } =
    await supabaseAdmin
      .from('cart_items')
      .delete()
      .eq('id', cartitemid)
      .eq('cart_id', cart.id)
      .select()
      .single();

  if (deletedcartitemerror || !deletedcartitem) {
    logger.error({ deletedcartitemerror }, 'Error deleting cart item');
    return res.status(500).json({ message: 'Error deleting cart item' });
  }

  return res.status(200).json({
    message: 'Cart item deleted successfully',
  });
};

export const getcart = async (req: Request, res: Response) => {
  if (!req.user || !req.user.id) {
    return res.status(401).json({
      message: 'Unauthorized',
      code: AuthErrorCode.TOKEN_EXPIRED,
    });
  }
  const userid = req.user.id;
  const currency = req.currency;
  const rates = await getCachedRates();
  const rate = getRate(rates, currency);

  const { data: existingcart, error: existingcarterror } = await supabaseAdmin
    .from('carts')
    .select(`*,user_id(fullName)`)
    .eq('user_id', userid)
    .single();
  if (existingcarterror || !existingcart) {
    logger.error({ existingcarterror }, 'Cart not found');
    return res.status(404).json({ message: 'Cart not found' });
  }
  const { data: cartitems, error: cartitemserror } = await supabaseAdmin
    .from('cart_items')
    .select(`*,product:product_id(name,slug,image,description,color)`)
    .eq('cart_id', existingcart.id);

  if (cartitemserror) {
    logger.error({ cartitemserror }, 'Error retrieving cart items');
    return res.status(500).json({ message: 'Error retrieving cart items' });
  }

  const convertedItems = cartitems.map((item) => ({
    ...item,
    price: parseFloat((item.price * rate).toFixed(2)),
    unitprice: parseFloat((item.unitprice * rate).toFixed(2)),
  }));

  return res.status(200).json({
    message: 'Cart items retrieved successfully',
    cartitems: convertedItems,
  });
};
